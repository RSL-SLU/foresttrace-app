import { useEffect, useState } from 'react';
import StoryCard, { opensOutside } from '../components/StoryCard';
import { FEATURED_STORIES, embedUrl, findStory, storyLink } from '../content/featuredStories';
import '../styles/infopage.css';
import '../styles/stories.css';

/** A featured story inside ForestTrace: a slim bar over the story's own site. */
function StoryReader({ story, onClose, onOpenOnMap }) {
  const [loaded, setLoaded] = useState(false);
  const [copied, setCopied] = useState(false);

  async function share() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${storyLink(story.slug)}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked: the address bar has the same link */ }
  }

  return (
    <div className="fs-reader">
      <div className="fs-bar">
        <button type="button" className="fs-bar-btn" onClick={onClose}>← Stories</button>
        <strong className="fs-bar-title">{story.title}</strong>
        {story.status && <span className="fs-status">{story.status}</span>}
        <span className="fs-bar-actions">
          {story.map && (
            <button type="button" className="fs-bar-btn" onClick={() => onOpenOnMap(story)}>🗺️ {story.map.label}</button>
          )}
          <button type="button" className="fs-bar-btn" onClick={share}>{copied ? 'Link copied' : 'Share'}</button>
          <a className="fs-bar-btn" href={story.url} target="_blank" rel="noopener noreferrer">Open in new tab ↗</a>
        </span>
      </div>
      {story.note && <p className="fs-note">{story.note}</p>}
      <div className="fs-frame">
        {!loaded && <p className="fs-loading" role="status">Loading the story… If nothing appears, open it in a new tab.</p>}
        {/* No top-navigation: a story can't take ForestTrace's page away. Same
            origin here means the story's own, so its storage keeps working. */}
        <iframe
          key={story.slug}
          src={embedUrl(story)}
          title={story.title}
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-forms"
          allow="fullscreen; clipboard-write"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => setLoaded(true)}
        />
      </div>
    </div>
  );
}

function StoriesPage({ onBack, slug = null, onOpenStory, onOpenOnMap }) {
  const story = findStory(slug);
  const framed = story && story.frameable !== false && !opensOutside(story);

  useEffect(() => { window.scrollTo(0, 0); }, [slug]);

  if (framed) return <StoryReader story={story} onClose={() => onOpenStory(null)} onOpenOnMap={onOpenOnMap} />;

  return (
    <div className="infopage">
      <div className="infopage-inner fs-page">
        <button className="infopage-back" onClick={onBack}>← Back to Map</button>
        <p className="infopage-tag">Stories</p>
        <h1 className="infopage-title">Research told through maps</h1>
        <p className="infopage-lead">
          Featured studies from the Remote Sensing Lab and partners, built on the forests ForestTrace monitors.
        </p>
        {/* A shared link opened on a phone lands here: put that story first */}
        <div className="fs-grid">
          {[...FEATURED_STORIES]
            .sort((a, b) => Number(b.slug === slug) - Number(a.slug === slug))
            .map((s) => <StoryCard key={s.slug} story={s} onOpen={onOpenStory} onOpenOnMap={onOpenOnMap} />)}
        </div>
      </div>
    </div>
  );
}

export default StoriesPage;
