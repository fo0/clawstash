import MarkdownBody from '../../components/MarkdownBody';
import './content.css';
import './tables.css';
import './kept.css';

/** Markup that `renderPage` has sanitised, as a page and nothing around it. */
export function PageHtml({ html, className }: { html: string; className: string }) {
  return (
    <div className={`in in-wrap ${className}`}>
      <div className="in-md">
        <MarkdownBody html={html} />
      </div>
    </div>
  );
}
