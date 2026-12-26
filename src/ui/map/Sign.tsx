import { memo } from 'react';
import { Values } from '../shared/Values';
import { Link } from '../app/Link';
import type { Mood } from './chosen';
import type { Box } from './layout';
import { NEW, type Look } from './look';
import type { SignData } from './model';
import type { OnSign } from './reasonPlaces';
import { placeOf, tipOf } from './ways';

interface Props {
  sign: SignData;
  look: Look;
  box: Box;
  mood?: Mood['mood'];
  chosen?: string;
  lit?: ReadonlySet<string>;
  reason?: OnSign;
  tabStop: string;
}

export const Sign = memo(function Sign(props: Props) {
  const { sign, look, box, mood, chosen, lit, reason, tabStop } = props;
  const { id, change, state, weak } = sign;
  const { lettering, values, text } = look;
  const isNew = change?.kind === 'new';
  return (
    <li
      className={['mp-sign', change && 'hot', mood].filter(Boolean).join(' ')}
      data-pick={id}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <Link
        to={placeOf(sign)}
        className="mp-name"
        title={tipOf(sign, state, look.cut)}
        dir="auto"
        aria-label={sign.name}
        aria-describedby={`mp-${id}`}
        data-key={id}
        tabIndex={tabStop === id ? 0 : -1}
        style={{
          fontSize: lettering.size,
          fontWeight: lettering.weight,
          lineHeight: `${lettering.line}px`,
          letterSpacing: `${lettering.tight}em`,
        }}
      >
        {look.name.map((line) => (
          <span key={line} className="mp-line">
            {line}
          </span>
        ))}
      </Link>
      <div
        id={`mp-${id}`}
        className={weak ? 'mp-body mp-weak' : 'mp-body'}
        style={{ top: look.bodyTop }}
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
      {look.leaves.length > 0 && (
        <div
          className={reason?.overNames ? 'mp-leaves off' : 'mp-leaves'}
          style={{ left: look.leavesLeft, top: look.leavesTop }}
        >
          {look.leaves.map((row) => (
            <p key={row[0]!.key}>
              {row.map(({ key, text: name, stash, hot }) => {
                const state = [hot && 'hot', key === chosen && 'on', lit?.has(key) && 'lit'];
                const className = ['mp-leaf', ...state].filter(Boolean).join(' ');
                return stash ? (
                  <Link
                    key={key}
                    to={placeOf(stash)}
                    className={className}
                    dir="auto"
                    title={tipOf(stash)}
                    aria-label={stash.name}
                    data-key={key}
                    data-pick={key}
                    data-name=""
                    tabIndex={tabStop === key ? 0 : -1}
                  >
                    {name}
                  </Link>
                ) : (
                  <span key={key} className={className}>
                    {name}
                  </span>
                );
              })}
            </p>
          ))}
        </div>
      )}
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
