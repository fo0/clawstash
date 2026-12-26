import { useMemo } from 'react';
import { isBinaryFile } from '../../utils/attachment';
import { fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { useApp } from '../app/store';
import { Content } from '../content/Content';
import { languageOf } from '../content/kind';
import { Foot } from './Foot';
import { Maximize } from './frame';
import { useLinePlace } from './useLinePlace';
import { fileOf, lineNumbers, wrapLines, type TabProps } from './useStash';
import './source.css';

/** One file as it is stored, with its line numbers. */
export function SourceTab({ stash, route, wish }: TabProps) {
  const { width } = useApp();
  const phone = width === 'phone';
  const wrap = wrapLines.use() === 'true';
  const numbers = lineNumbers.use() === 'true';
  const file = fileOf(stash, route);
  const { box, onClick } = useLinePlace(route, file?.filename ?? '', wish);
  const facts = useMemo(
    () => file && `${file.language || languageOf(file)}, ${formatBytes(fileDataSize(file))}`,
    [file],
  );
  if (!file) return <p className="t-none">No files</p>;

  const switches = !isBinaryFile(file) && (
    <>
      <Switch
        label="Wrap"
        title="Break long lines"
        on={wrap}
        onSwitch={(on) => wrapLines.set(on ? 'true' : 'false')}
      />
      <Switch
        label={phone ? 'Lines' : 'Line numbers'}
        title="Line numbers"
        on={numbers}
        onSwitch={(on) => lineNumbers.set(on ? 'true' : 'false')}
      />
    </>
  );
  return (
    <div className="sp-page">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events --
          a click on a line number only names the line in the address, which can be typed there */}
      <div
        ref={box}
        className="sd-source t-scroll"
        role="region"
        aria-label={file.filename}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys scroll it
        tabIndex={0}
        onClick={onClick}
      >
        <div className="sd-text">
          <Content
            file={file}
            mode="source"
            wrap={wrap}
            numbers={numbers}
            marks={route.line > 0 ? { lines: [{ from: route.line, to: route.line }] } : undefined}
          />
        </div>
      </div>
      {phone ? (
        <Foot pages={null} phone id={stash.id} front={file}>
          {switches}
        </Foot>
      ) : (
        <footer className="sp-foot">
          <span className="t-quiet t-cut sd-facts">{switches && facts}</span>
          <span className="t-acts t-end">
            {switches}
            <Maximize />
          </span>
        </footer>
      )}
    </div>
  );
}

interface SwitchProps {
  label: string;
  title: string;
  on: boolean;
  onSwitch: (on: boolean) => void;
}

function Switch({ label, title, on, onSwitch }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={title}
      className="t-toggle"
      onClick={() => onSwitch(!on)}
    >
      <i className={on ? 't-sw on' : 't-sw'} />
      {label}
    </button>
  );
}
