import { Fragment } from 'react';
import { Link } from '../app/Link';
import { Values } from '../shared/Values';
import type { Chosen } from './chosen';
import type { FootItem } from './footer';
import type { Plan } from './plan';
import { placeOf, REST, tipOf } from './ways';

interface Props {
  plan: Plan;
  chosen: Chosen | null;
  tabStop: string;
}

/** The stashes on their own, in as many lines as the window gives, changed ones first. */
export function Foot({ plan, chosen, tabStop }: Props) {
  const { foot, type } = { foot: plan.foot, type: plan.frame.foot };
  if (foot.length === 0) return null;
  const show = ({ key, text, stash, value }: FootItem) => {
    if (key === 'title') return <h2 className="mp-own mp-title">{text}</h2>;
    const tab = { 'data-key': key, tabIndex: tabStop === key ? 0 : -1 };
    if (key === 'more' || key === 'ended') {
      const { route, title } = REST[key];
      return (
        <Link to={route} className="mp-own mp-rest" title={title} {...tab}>
          {text}
        </Link>
      );
    }
    const mood = chosen && (chosen.id === key ? 'on' : chosen.reasons.has(key) ? 'lit' : 'dim');
    return (
      <Link
        to={placeOf(stash!)}
        className={['mp-own', stash!.change && 'hot', mood].filter(Boolean).join(' ')}
        title={tipOf(stash!)}
        aria-label={stash!.name}
        data-pick={key}
        data-name=""
        {...tab}
      >
        <bdi>{text}</bdi>
        {value && <Values values={[value]} />}
      </Link>
    );
  };
  return (
    <div
      className={chosen ? 'mp-foot dim' : 'mp-foot'}
      style={{ top: type.y, height: type.h, fontSize: type.type.size }}
    >
      {foot.map((line) => (
        <div key={line[0]!.key} className="mp-row">
          {line.map((item) => (
            <Fragment key={item.key}>{show(item)}</Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}
