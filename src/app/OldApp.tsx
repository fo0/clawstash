import App from '../App';
import ErrorBoundary from '../components/ErrorBoundary';
import '../styles/app.css';
import '../styles/editor-attachments.css';

/**
 * The GUI of today with its own style sheets. They are imported here and not in
 * `layout.tsx`, so the new GUI never loads them (`Gate.tsx`).
 */
export default function OldApp() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
