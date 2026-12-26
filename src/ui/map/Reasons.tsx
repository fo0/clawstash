import type { Chosen } from './chosen';

/** The reasons that stand beside the signs: tags, and the plate for names without a sign. */
export function Reasons({ chosen: { tags, plate } }: { chosen: Chosen }) {
  return (
    <>
      {tags.map(({ id, why, x, y, w, h }) => (
        <p key={id} className="mp-tag" dir="auto" style={{ left: x, top: y, width: w, height: h }}>
          {why}
        </p>
      ))}
      {plate && (
        <div className="mp-plate" style={{ left: plate.x, top: plate.y, width: plate.w }}>
          {plate.lines.map(({ names, why }, line) => (
            <p key={line}>
              {names && <b dir="auto">{names}</b>} {why}
            </p>
          ))}
        </div>
      )}
    </>
  );
}

/** In the row above the map, when no place near the chosen one is free. */
export function ReasonRow({ chosen: { row } }: { chosen: Chosen }) {
  if (row.length === 0) return null;
  return (
    <p
      className="mp-reasons"
      title={row.map(({ names, why }) => `${names.join(', ')} ${why}`).join('\n')}
    >
      {row.map(({ names, why }) => (
        <span key={why}>
          <b dir="auto">{names.join(', ')}</b> <span>{why}</span>{' '}
        </span>
      ))}
    </p>
  );
}
