import { memo } from 'react';
import { Link } from '../app/Link';
import { Values } from '../shared/Values';
import type { Chosen } from './chosen';
import type { FootItem } from './footer';
import type { Frame } from './layout';
import { placeOf, REST, tipOf } from './ways';
import { homeOf, type Cast, type Piece } from './zoom/cast';

interface Props {
  foot: Cast['foot'];
  level: number;
  frame: Frame;
  chosen: Chosen | null;
  tabStop: string;
}

function Own({
  piece,
  level,
  chosen,
  tabStop,
}: Omit<Props, 'foot' | 'frame'> & { piece: Piece<FootItem> }) {
  const { key, text, stash, value } = piece.what;
  const [left, top] = homeOf(piece, level);
  const isHere = !!piece.places[level];
  const place = { 'data-t': piece.key, hidden: !isHere, style: { left, top } };
  if (key === 'title') {
    return (
      <h2 {...place} className="mp-part mp-own mp-title">
        {text}
      </h2>
    );
  }
  const tab = { 'data-key': key, 'data-focus': key, tabIndex: isHere && tabStop === key ? 0 : -1 };
  if (key === 'more' || key === 'ended') {
    const { route, title } = REST[key];
    return (
      <Link {...place} {...tab} to={route} className="mp-part mp-own mp-rest" title={title}>
        {text}
      </Link>
    );
  }
  const mood =
    chosen && isHere && (chosen.id === key ? 'on' : chosen.reasons.has(key) ? 'lit' : 'dim');
  return (
    <Link
      {...place}
      {...tab}
      to={placeOf(stash!)}
      className={['mp-part mp-own', stash!.change && 'hot', mood].filter(Boolean).join(' ')}
      title={tipOf(stash!)}
      aria-label={stash!.name}
      data-pick={key}
      data-name=""
    >
      <bdi>{text}</bdi>
      {value && <Values values={[value]} />}
    </Link>
  );
}

/** The stashes on their own, in as many lines as the window gives, changed ones first. */
export const Foot = memo(function Foot({ foot, level, frame, chosen, tabStop }: Props) {
  if (foot.length === 0) return null;
  const { y: top, h: height, type } = frame.foot;
  return (
    <div
      className={chosen ? 'mp-foot dim' : 'mp-foot'}
      data-t="foot"
      hidden={!foot.some(({ places }) => places[level])}
      style={{ top, height, fontSize: type.size }}
    >
      {foot.map((piece) => (
        <Own key={piece.key} {...{ piece, level, chosen, tabStop }} />
      ))}
    </div>
  );
});
