import { opensOutside } from './StoryCard';
import '../styles/stories.css';

/** A featured story suggested in a module's panel. */
function StoryHint({ story, onOpen }) {
  return (
    <button
      type="button"
      className="fs-hint"
      onClick={() => (opensOutside(story) ? window.open(story.url, '_blank', 'noopener') : onOpen(story.slug))}
    >
      <img src={story.image} alt="" loading="lazy" />
      <span className="fs-hint-text">
        <span className="fs-hint-label">Featured story{story.status ? ` · ${story.status}` : ''}</span>
        <strong>{story.title}</strong>
      </span>
    </button>
  );
}

export default StoryHint;
