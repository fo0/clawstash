import { PageHtml } from '../content/PageHtml';
import './change-page.css';

export { inPage } from './inPage';

/** The changed parts of a Markdown file as a page. No diagram is in it, so nothing is drawn later. */
export const PageChange = ({ html }: { html: string }) => (
  <PageHtml html={html} className="sv-page" />
);
