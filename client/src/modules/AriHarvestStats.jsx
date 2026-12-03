import { useState, useEffect, useMemo } from 'react';
import { ComposedChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { loadAriStats, summarizeAri } from '../utils/ariStats';
import { ARI_WINDOW_YEARS, REGION_LABELS } from '../utils/borealLayers';

const fmtHa = (v) => `${Math.round(v).toLocaleString('en-US')} ha`;

/** Official inventory (ARI) figures for the selected FMUs: harvest records, no model. */
function AriHarvestStats({ regions, year, years, regionAreaHa }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadAriStats()
      .then((s) => { if (!cancelled) setStats(s); })
      .catch((err) => {
        console.error('[AriStats]', err);
        if (!cancelled) setError(true);
      });
    return () => { cancelled = true; };
  }, []);

  const summary = useMemo(
    () => (stats ? summarizeAri(stats, regions, years) : null),
    [stats, regions, years],
  );

  if (error) {
    return (
      <div className="module-section">
        <h3>Harvest Records</h3>
        <p className="no-data">Could not load the harvest figures.</p>
      </div>
    );
  }
  if (!summary) return null;

  const { rows, missing, lastRecordYear } = summary;
  const row = summarizeAri(stats, regions, [Number(year)]).rows[0];
  const percent = regionAreaHa ? (row.accumulated / regionAreaHa) * 100 : null;
  const noFigures = missing.length === regions.length;

  return (
    <>
      <div className="module-section">
        <h3>Harvest Records ({year})</h3>
        {noFigures ? (
          <p className="no-data">No harvest records for this region.</p>
        ) : (
          <div className="stat-item">
            <div className="stat-label">Accumulated clearcut ({ARI_WINDOW_YEARS}-year window)</div>
            <div className="stat-value">{fmtHa(row.accumulated)}</div>
            {percent !== null && (
              <>
                <div className="stat-bar">
                  <div className="stat-fill" style={{ width: `${Math.min(100, percent)}%` }} />
                </div>
                <div className="stat-sub">
                  {percent.toFixed(2)}% of total FMU area ({(regionAreaHa / 1000).toFixed(0)}k ha)
                </div>
              </>
            )}
            <div className="stat-sub">
              {row.recorded
                ? `Harvested in ${year}: ${fmtHa(row.annual)}`
                : `Records end in ${lastRecordYear}, so ${year} has no annual figure and the window covers ${row.windowYears} of ${ARI_WINDOW_YEARS} years.`}
            </div>
          </div>
        )}
        {missing.length > 0 && !noFigures && (
          <p className="stat-sub">No harvest figures for {missing.map((r) => REGION_LABELS[r] || r).join(', ')}.</p>
        )}
      </div>

      {!noFigures && (
        <div className="module-section">
          <h3>Harvest Records — Timeline</h3>
          <div className="biomass-chart">
            <ResponsiveContainer width="100%" height={220}>
              <ComposedChart data={rows} margin={{ left: 0, right: 12, top: 6, bottom: 4 }}>
                <XAxis dataKey="year" interval={0} height={40} angle={-45} textAnchor="end" tick={{ fontSize: 11 }} />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0))}
                  label={{ value: 'ha', angle: -90, position: 'insideLeft', offset: 10, style: { fontSize: 11 } }}
                  width={42}
                />
                <Tooltip
                  formatter={(v, name, { payload }) => (name === 'annual'
                    ? [payload.recorded ? fmtHa(v) : 'no records yet', 'Harvested this year']
                    : [fmtHa(v), `Harvested in the ${ARI_WINDOW_YEARS - 1} years before`])}
                  labelFormatter={(label) => `Year ${label}`}
                  labelStyle={{ fontSize: 12 }}
                  itemStyle={{ fontSize: 12 }}
                />
                <Bar dataKey="prior" stackId="a" fill="#d97706" name="prior">
                  {rows.map((d) => (
                    <Cell key={d.year} fillOpacity={d.windowYears < ARI_WINDOW_YEARS ? 0.45 : 1} />
                  ))}
                </Bar>
                <Bar dataKey="annual" stackId="a" fill="#dc2626" name="annual" radius={[2, 2, 0, 0]} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="stat-sub">
            Ontario Annual Report harvest records (regular clearcuts), {regions.length === 1 ? '1 FMU' : `${regions.length} FMUs`}.
            Red: harvested that year. Amber: the {ARI_WINDOW_YEARS - 1} years before. Faded: incomplete window.
          </div>
        </div>
      )}
    </>
  );
}

export default AriHarvestStats;
