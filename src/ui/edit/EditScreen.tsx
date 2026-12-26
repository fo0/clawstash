import { api, isNotFoundError } from '../../api';
import { Screen } from '../app/Screen';
import type { EditRoute, NewRoute } from '../app/route';
import { useLoad } from '../app/useLoad';
import { EditForm } from './EditForm';

/** Writing: a stash that is there, a copy of one, or a new one. */
export function EditScreen({ route }: { route: EditRoute | NewRoute }) {
  const id = route.screen === 'edit' ? route.id : route.from;
  // The same key as the page: what it shows is there at once.
  const { data, error, reload } = useLoad(id ? `stash/${id}` : null, () => api.getStash(id));
  const gone = isNotFoundError(error);
  if (id && !data) {
    return (
      <Screen title={route.screen === 'edit' ? 'Edit' : 'New stash'} ready={!!error}>
        {error && (
          <div className="t-none" role="alert">
            <p>{gone ? 'There is no such stash' : error.message}</p>
            {!gone && (
              <button type="button" className="t-btn" onClick={reload}>
                Try again
              </button>
            )}
          </div>
        )}
      </Screen>
    );
  }
  return route.screen === 'edit' ? (
    <EditForm key={route.id} stash={data} deleted={gone} />
  ) : (
    <EditForm key={route.from} template={data} fresh={!route.from && !route.as} />
  );
}
