import { storyLink } from '../content/featuredStories';
import '../styles/stories.css';

// Stories scroll on their own; inside a frame on a phone that traps the page.
export const opensOutside = (story) => story.frameable === false
  || window.matchMedia?.('(max-width: 768px)').matches;

/** One featured story, on the landing page and the Stories page. */
function StoryCard({ story, onOpen, onOpenOnMap }) {
  function handleClick(e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;   // let the browser open a tab
    e.preventDefault();
    if (opensOutside(story)) window.open(story.url, '_blank', 'noopener');
    else onOpen(story.slug);
  }

  return (
    <article className="fs-card">
      <a className="fs-link" href={storyLink(story.slug)} onClick={handleClick}>
      <div className="fs-cover">
        <img src={story.image} alt="" loading="lazy" />
        {story.status && <span className="fs-status">{story.status}</span>}
      </div>
      <div className="fs-body">
        <p className="fs-meta">{story.topic} · {story.place}</p>
        <h3 className="fs-title">{story.title}</h3>
        <p className="fs-summary">{story.summary}</p>
        <dl className="fs-facts">
          {story.facts.map((f) => (
            <div key={f.label}><dt>{f.value}</dt><dd>{f.label}</dd></div>
          ))}
        </dl>
        <span className="fs-more">Read story →</span>
      </div>
      </a>
      <div className="fs-foot">
        {story.map && onOpenOnMap && (
          <button type="button" className="fs-map-btn" onClick={() => onOpenOnMap(story)}>🗺️ {story.map.label}</button>
        )}
        <p className="fs-credit">Figures as of {story.asOf}. {story.credit}</p>
      </div>
    </article>
  );
}

export default StoryCard;
