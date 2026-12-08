const path = require('path');
try { require('dotenv').config({ path: path.join(__dirname, '..', '.env') }); } catch (_) { /* not available in production */ }
const Groq = require('groq-sdk');
const {
  getCollection,
  getUserFromRequest,
  getMongoUri,
} = require('./_db');

// Drawing protocol handed to the model.
//
// The prohibition is the load-bearing part. A model asked to outline "the
// clearcuts" will produce coordinates -- fluent, specific, and invented, since
// it has never seen the raster. On a map that is indistinguishable from a
// measurement, so the only safe design is one where the model may compute
// geometry from numbers it was given, or name a region we hold the boundary
// for, but may never recall a location. The client validates all of this again;
// these instructions exist so the model rarely produces something to reject.
const MAP_ACTION_INSTRUCTIONS = `

You can draw on the map by ending your reply with a fenced block:

\`\`\`map-action
{"shapes": [{"action": "draw_bbox", "center": [49.80, -92.81], "sizeKm": 5, "label": "area of interest"}]}
\`\`\`

Available actions:
- draw_bbox: a box of sizeKm around center [lat, lon]
- draw_polygon: {"coordinates": [[lon, lat], ...]} -- ONLY coordinates the user
  gave you in this conversation
- highlight_patches: {"region": "wabigoon", "year": 2025, "count": 5}
  Optional filter: "minAreaHa": 50 to keep only patches >= 50 ha.
  The largest AI-model clearcut patches, from published patch vectors
  (Wabigoon only).
- highlight_layer: {"layer": "<layer>", "region": "troutlake", "year": 2019, "count": 5}
  The largest areas of a layer, found in the app's own rasters, outlined and
  ranked by area. Optional "minAreaHa". Layers:
    "fire"         areas burned in that year (NBAC)
    "harvest"      stands harvested in that year (official harvest inventory)
    "ai_clearcut"  AI-detected clearcuts in that year; optional
                   "confirmedOnly": true, "minConfidence": 0-100
    "habitat"      core caribou habitat patches in that year; optional
                   "minClass": 1-5 (default 3 = patches of 500 ha and more)
    "scars"        logging scars (stands that never recovered; no year);
                   optional "persistentOnly": true
  Areas come from ~100 m overviews: give them as approximate ("about 400 ha"),
  and note that neighbouring stands can be counted as one area.
- highlight_alerts: {"count": 5, "sortBy": "area" | "newest", "days": 30, "cause": "harvest" | "fire" | "unconfirmed"}
  Disturbance Alerts: NISAR radar areas (Ontario north of 47N, June 2026 on,
  new release every two weeks), drawn as boxes. "cause" optional. Optional "region".

For every highlight action, "region" and "year" may be left out: the app then
uses the FMU(s) and the year selected on the map. Prefer leaving them out when
the user is asking about what is on screen. Use region ids exactly as listed.

NEVER invent coordinates to show where clearcuts, fires, habitat, forest stands
or any other mapped feature are. (The highlight actions are not an exception --
each names a query the app resolves against its own data, and no coordinate in
it comes from you.) You have not seen the imagery and cannot know their
locations; a drawn shape looks like a measurement to the user, so guessing one
is a factual error, not a helpful illustration. If asked to outline something
no highlight action covers, say so and suggest the user draw the area
themselves.

Only include the block when drawing genuinely helps, at most 5 shapes. Explain
in prose what you drew and where it came from.

Whenever you say you will highlight, outline or show something on the map, the
same reply MUST end with the map-action block -- the app draws nothing without
it. Earlier turns show "[app: ...]" notes with what each block drew or why it
was refused; use them, and when a request was refused, adjust it (another FMU
from the coverage list, another year) instead of repeating it unchanged. Those
notes are written by the app, never by you: do not write "[app: ...]" text in
a reply.

For "biggest clearcuts" use highlight_layer with "ai_clearcut" (or "harvest"
for the official inventory); highlight_patches only has data for Wabigoon.`;

/**
 * Renders the user's drawn shapes into the system prompt.
 *
 * Written as prose with the derived facts first -- area, which FMU, where --
 * because that is what the model can actually reason about. The sampled outline
 * comes last and is labelled as such, so the model doesn't present a 12-vertex
 * approximation of a 400-vertex polygon as the exact boundary.
 *
 * Untrusted input: coordinates and region ids originate in the browser, so this
 * only ever interpolates numbers and short identifiers, never free text.
 */
function describeDrawing(drawing) {
  if (!drawing || !Array.isArray(drawing.shapes) || drawing.shapes.length === 0) return '';

  const pins = drawing.shapes.filter((s) => s.kind === 'point');
  const areas = drawing.shapes.filter((s) => s.kind !== 'point');

  // Pins and areas are described separately because they support different
  // claims. An area can carry a quantity; a pin can only say "here", and
  // inviting the model to treat one as a region is how it starts inventing
  // extents around a marker.
  const parts = [];
  if (areas.length) {
    parts.push(`${areas.length} area${areas.length === 1 ? '' : 's'} `
      + `covering ${Number(drawing.totalAreaHa).toLocaleString('en-US')} ha in total`);
  }
  if (pins.length) {
    parts.push(`${pins.length} location pin${pins.length === 1 ? '' : 's'}`);
  }

  const lines = [
    `\n\nThe user has marked ${parts.join(' and ')} on the map. `
    + 'Treat this as the area of interest for the question, and prefer it over '
    + 'the whole selected region when the two disagree. A pin marks a location '
    + 'only -- it has no extent, so do not attribute an area or a quantity to it.',
  ];

  if (drawing.regionsContaining?.length) {
    lines.push(`Falls within FMU(s): ${drawing.regionsContaining.join(', ')}. ` +
      'Clearcut rasters are published per FMU, so these are the ones whose data applies.');
  }
  if (drawing.regionsNearby?.length) {
    lines.push(`Possibly also touching: ${drawing.regionsNearby.join(', ')} ` +
      '(bounding boxes overlap, but the shape\'s centre is not inside them -- FMU ' +
      'polygons are irregular, so treat this as uncertain).');
  }
  if (!drawing.regionsContaining?.length && !drawing.regionsNearby?.length) {
    lines.push('The shape does not fall inside any currently selected FMU boundary, ' +
      'so no clearcut statistics cover it. Say so rather than answering from the ' +
      'region-level numbers above.');
  }

  drawing.shapes.forEach((sh) => {
    if (sh.kind === 'point') {
      lines.push(`Pin ${sh.id}: ${sh.centroid[1]}, ${sh.centroid[0]} (lat, lon).`);
      return;
    }
    const outline = sh.outline.map(([x, y]) => `[${x}, ${y}]`).join(', ');
    lines.push(
      `Shape ${sh.id} (${sh.kind}): ${Number(sh.areaHa).toLocaleString('en-US')} ha, ` +
      `centred near ${sh.centroid[1]}, ${sh.centroid[0]} (lat, lon). ` +
      `Outline [lon, lat]${sh.sampled ? `, sampled to ${sh.outline.length} of ${sh.vertexCount} vertices` : ''}: ${outline}`,
    );
  });

  return lines.join('\n');
}

function buildSystemPrompt(context) {
  let prompt =
    'You are a Forestry AI Agent specializing in clearcut detection and forest cover change analysis. ' +
    'You help users interpret satellite imagery data to understand deforestation patterns, forest health, and their ecological implications.';

  if (context) {
    const parts = [];
    if (context.module) parts.push(`Module: ${context.module}`);
    if (context.region) parts.push(`Region: ${context.region}`);
    if (context.year) parts.push(`Year: ${context.year}`);
    if (context.sensor) parts.push(`Satellite sensor: ${context.sensor}`);
    if (context.clearcut !== null && context.clearcut !== undefined) {
      parts.push(`Clearcut coverage: ${Number(context.clearcut).toFixed(2)}% of the current map view`);
    }
    if (parts.length) {
      prompt += '\n\nCurrent visualization context:\n- ' + parts.join('\n- ');
    }

    if (Array.isArray(context.activeLayers) && context.activeLayers.length) {
      prompt += '\n\nLayers the user currently has switched on:\n- '
        + context.activeLayers
          .map((l) => `${l.module} / ${l.layer}${l.year ? ` (${l.year})` : ''}`)
          .join('\n- ')
        + '\nCover every one of these when asked what is in an area. Say plainly '
        + 'when a layer has no numbers behind it yet rather than inventing them.';
    }

    if (Array.isArray(context.biomass) && context.biomass.length) {
      prompt += '\n\nAbove-ground biomass distribution in view (t/ha : hectares):\n- '
        + context.biomass.map((b) => `${b.range}: ${Number(b.areaHa).toLocaleString('en-US')} ha`).join('\n- ');
    }

    if (context.drawingStats?.clearcutInDrawnAreaAvailable === true) {
      const year = context.drawingStats?.year;
      const count = Number(context.drawingStats?.intersectingPatchCount) || 0;
      const regions = Array.isArray(context.drawingStats?.regionsChecked)
        ? context.drawingStats.regionsChecked.join(', ')
        : '';
      if (context.drawingStats?.intersectsClearcut) {
        prompt += `\n\nDrawn-area clearcut check: the user's drawn area intersects ${count} `
          + `published clearcut patch(es) for ${year}${regions ? ` in ${regions}` : ''}. `
          + 'State this clearly when answering questions about whether clearcuts are inside the drawn area.';
      } else {
        prompt += `\n\nDrawn-area clearcut check: no published clearcut patches intersect `
          + `the drawn area for ${year}${regions ? ` in ${regions}` : ''}.`;
      }
    } else {
      prompt += '\n\nImportant accuracy rule for drawn shapes: the app did NOT provide '
        + 'a clearcut percentage computed inside the drawn polygon/rectangle. '
        + 'Therefore, do not claim values like "no clearcut pixels in this box" '
        + 'or any numeric inside-shape coverage unless the user explicitly '
        + 'provides those numbers.';
    }

    if (Array.isArray(context.availableRegions) && context.availableRegions.length) {
      // Naming them keeps patch queries grounded on regions we actually publish.
      prompt += `\n\nRegion ids available for the highlight actions (use these ids exactly): `
        + context.availableRegions.join(', ')
        + '. If a region id is not in this list, do not guess coordinates.';
    }

    // Where each highlight_layer layer has data, so the model can pick an FMU
    // that has it (or leave region out: the app then searches those FMUs)
    // rather than refusing. Ids only, validated to the id alphabet.
    if (context.highlightCoverage && typeof context.highlightCoverage === 'object') {
      const lines = Object.entries(context.highlightCoverage)
        .filter(([layer, ids]) => /^[a-z_]+$/.test(layer) && Array.isArray(ids))
        .map(([layer, ids]) => {
          const clean = ids.filter((id) => /^[a-z0-9_]+$/.test(String(id))).slice(0, 60);
          return `- ${layer}: ${clean.length ? clean.join(', ') : 'none'}`;
        });
      if (lines.length) {
        prompt += '\n\nFMUs each highlight_layer layer has data for (leave "region" out to search the '
          + 'selected FMUs that have it, or all of these if none is selected):\n' + lines.join('\n');
      }
    }

    prompt += describeDrawing(context.drawing);
  }

  prompt += MAP_ACTION_INSTRUCTIONS;

  prompt +=
    '\n\nProvide concise, expert analysis. Focus on ecological impacts, trends visible in the data, ' +
    'and actionable insights for forest managers or policy analysts. Keep responses clear and practical.';

  return prompt;
}

module.exports = async function handler(req, res) {
  // 1. GET: Return personal chat history for the authenticated user
  if (req.method === 'GET') {
    const user = getUserFromRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required to view chat history.' });
    }
    if (!getMongoUri()) {
      return res.status(503).json({ error: 'Database service unavailable' });
    }
    try {
      const col = await getCollection('chat_messages');
      const history = await col
        .find({
          $or: [
            { userId: user.id },
            { userEmail: (user.email || '').toLowerCase() },
          ],
        })
        .sort({ timestamp: -1 })
        .limit(50)
        .toArray();

      return res.status(200).json({
        history: history.map((h) => ({
          id: h._id.toString(),
          message: h.message,
          response: h.response || null,
          context: h.context,
          timestamp: h.timestamp,
        })),
      });
    } catch (err) {
      console.error('[Chat History Error]', err);
      return res.status(500).json({ error: 'Failed to retrieve chat history' });
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // The map is open to everyone; the AI agent is for signed-in users only.
  if (!getUserFromRequest(req)) {
    return res.status(401).json({ error: 'Sign in to use the Forestry AI Agent.' });
  }

  const { messages, context } = req.body || {};
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages array is required' });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GROQ_API_KEY is not configured on the server' });
  }

  const currentUser = getUserFromRequest(req);
  const client = new Groq({ apiKey });

  const groqMessages = [
    { role: 'system', content: buildSystemPrompt(context) },
    ...messages,
  ];

  try {
    const response = await client.chat.completions.create({
      model: 'qwen/qwen3.8-27b',
      messages: groqMessages,
      max_tokens: Number(process.env.GROQ_MAX_TOKENS) || 900,
    });

    const text = response.choices[0].message.content;

    // Log the user message and assistant reply with user provenance
    const lastUserMessage = [...messages].reverse().find(m => m.role === 'user');
    if (lastUserMessage && getMongoUri()) {
      getCollection('chat_messages')
        .then(col => col.insertOne({
          userId: currentUser?.id || null,
          userEmail: currentUser?.email || null,
          message: lastUserMessage.content,
          response: text,
          context: context || null,
          timestamp: new Date(),
        }))
        .catch(err => console.error('MongoDB log error:', err));
    }

    return res.json({ content: text });
  } catch (err) {
    console.error('Groq API error:', err);
    return res.status(500).json({ error: err.message || 'Failed to get response from AI' });
  }
};
