import { oldUrl, type Route } from '../app/route';

/** Stands for a screen that is not built yet: the way to the same thing in the old GUI. */
export function OldView({ name, route }: { name: string; route: Route }) {
  return (
    <div className="t-none">
      <span>{name} is not built yet</span>
      <a className="t-btn" href={oldUrl(route)}>
        Open in the old view
      </a>
    </div>
  );
}
