import type { ChangedValue } from '../../knowledge-types';

/**
 * Old and new value on one line: orange struck through, then blue. Nothing else
 * in the GUI has these two colours.
 *
 *     <Values values={changed.values} />                label and both values
 *     <Values values={changed.values} max={2} bare />   without labels, "+3" at the end
 *
 * Each part keeps its own direction and none turns the line around.
 */
interface Props {
  values: readonly ChangedValue[];
  max?: number;
  bare?: boolean;
}

export function Values({ values, max = values.length, bare }: Props) {
  const more = values.length - max;
  return (
    <span className="t-values">
      {values.slice(0, max).map(({ label, old, now }, at) => (
        <span key={`${at} ${label}`} className="t-value">
          {!bare && label && <bdi className="t-value-of">{label}</bdi>}
          {old && (
            <s>
              <span className="t-hide">was </span>
              <bdi>{old}</bdi>
            </s>
          )}
          {now && (
            <b>
              <span className="t-hide">now </span>
              <bdi>{now}</bdi>
            </b>
          )}
        </span>
      ))}
      {more > 0 && <span className="t-quiet">+{more}</span>}
    </span>
  );
}
