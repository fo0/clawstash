import { memo } from 'react';
import { Values } from '../shared/Values';
import type { Mood } from './chosen';
import { StashLink } from './Links';
import { NEW, type LeafItem } from './look';
import type { OnSign } from './reasonPlaces';
import { placeOf, tipOf } from './ways';
import { homeOf, type BodyLook, type Piece, type SignPiece } from './zoom/cast';
import type { Run } from './zoom/runs';

interface Props {
  piece: SignPiece;
  level: number;
  mood?: Mood['mood'];
  chosen?: string;
  lit?: ReadonlySet<string>;
  reason?: OnSign;
  tabStop: string;
}

/** Where a part stands at a level; one that belongs to another level waits there unseen. */
const at = (piece: Piece, level: number) => {
  const [left, top] = homeOf(piece, level);
  return { 'data-t': piece.key, hidden: !piece.places[level], style: { left, top } };
};

function Name({ piece, level }: { piece: Piece<Run>; level: number }) {
  const { text, lettering } = piece.what;
  const { style, ...rest } = at(piece, level);
  return (
    <div
      {...rest}
      className="mp-part mp-word"
      dir="auto"
      // The link over the sign says it.
      aria-hidden="true"
      style={{
        ...style,
        fontSize: lettering.size,
        fontWeight: lettering.weight,
        lineHeight: `${lettering.line}px`,
        letterSpacing: `${lettering.tight}em`,
      }}
    >
      {text}
    </div>
  );
}

function Body(props: { piece: Piece<BodyLook>; level: number; id: string; of: SignPiece['what'] }) {
  const { piece, level, id } = props;
  const { weak, change } = props.of.sign;
  const { values, text } = piece.what;
  const isNew = change?.kind === 'new';
  return (
    <div
      {...at(piece, level)}
      id={piece.places[level] && `mp-${id}`}
      className={weak ? 'mp-part mp-body mp-weak' : 'mp-part mp-body'}
    >
      {values.map((row) => (
        <p key={row[0]!.key} className="mp-values">
          <Values values={row} />
        </p>
      ))}
      <div dir="auto">
        {text.map((line, at) => (
          <p key={at} className="mp-line">
            {at === 0 && isNew ? (
              <>
                <bdi className="mp-new">New</bdi> {line.slice(NEW.length)}
              </>
            ) : (
              line
            )}
          </p>
        ))}
      </div>
    </div>
  );
}

function Leaf(
  props: Pick<Props, 'level' | 'chosen' | 'lit' | 'tabStop'> & { piece: Piece<LeafItem> },
) {
  const { piece, level, chosen, lit, tabStop } = props;
  const { key, text, stash, hot } = piece.what;
  const isHere = !!piece.places[level];
  const state = isHere && [key === chosen && 'on', lit?.has(key) && 'lit'];
  const className = ['mp-part mp-leaf', hot && 'hot', ...(state || [])].filter(Boolean).join(' ');
  const place = at(piece, level);
  if (!stash) {
    return (
      <span {...place} className={className}>
        {text}
      </span>
    );
  }
  return (
    <StashLink
      {...place}
      to={placeOf(stash)}
      className={className}
      dir="auto"
      title={tipOf(stash)}
      aria-label={stash.name}
      data-key={key}
      data-focus={key}
      data-pick={key}
      data-name=""
      tabIndex={isHere && tabStop === key ? 0 : -1}
    >
      {text}
    </StashLink>
  );
}

/**
 * A sign with all it says at any level. The plate, the words and the names lie
 * on each other as parts, so that each can move by itself while the map zooms
 * (`zoom/engine.ts`) and none is laid out anew.
 */
export const Sign = memo(function Sign(props: Props) {
  const { piece, level, mood, chosen, lit, reason, tabStop } = props;
  const { key: id, names, bodies, leaves } = piece;
  const isHere = !!piece.places[level];
  const placed = piece.placed[level] ?? piece.what;
  const { sign, look } = placed;
  const [left, top, width, height] = homeOf(piece, level);
  return (
    <li
      className={['mp-sign', sign.change && 'hot', mood].filter(Boolean).join(' ')}
      data-pick={id}
      data-t={id}
      hidden={!isHere}
      style={{ left, top, width, height }}
    >
      <span className="mp-back" />
      {names.map((name) => (
        <Name key={name.key} piece={name} level={level} />
      ))}
      {bodies.map((body) => (
        <Body key={body.key} piece={body} level={level} id={id} of={placed} />
      ))}
      <StashLink
        to={placeOf(sign)}
        className="mp-name"
        title={tipOf(sign, sign.state, look.cut)}
        aria-label={sign.name}
        aria-describedby={`mp-${id}`}
        data-key={id}
        tabIndex={isHere && tabStop === id ? 0 : -1}
      />
      <div className={reason?.overNames ? 'mp-leaves off' : 'mp-leaves'}>
        {leaves.map((leaf) => (
          <Leaf key={leaf.key} {...{ piece: leaf, level, chosen, lit, tabStop }} />
        ))}
      </div>
      {reason && (
        <p className="mp-why" dir="auto" style={{ top: look.bodyTop }}>
          {reason.lines.map((line) => (
            <span key={line} className="mp-line">
              {line}
            </span>
          ))}
        </p>
      )}
    </li>
  );
});
