import type { StashFile } from '../../types';
import type { OutlineItem } from '../content/outline';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import type { Place } from './place';

/** A heading of the page, or a file as the first one of its own. */
export interface Section extends Place {
  text: string;
  /** 0 is a file. */
  level: number;
  /** Id of the heading on the page. */
  id: string;
}

/** Files and their headings in the order of the page. */
export function sectionsOf(
  files: readonly StashFile[],
  outlines: Readonly<Record<string, OutlineItem[]>>,
): Section[] {
  return files.flatMap(({ filename: file }) => {
    const heads = (outlines[file] ?? []).filter((head) => head.level <= 3);
    const top = Math.min(...heads.map((head) => head.level));
    // The only heading of its rank at the start is the title of the file.
    const [first] = heads;
    const titled = first?.level === top && heads.filter((it) => it.level === top).length === 1;
    const inside = (titled ? heads.slice(1) : heads).map((head) => ({
      file,
      line: head.line,
      text: head.text,
      level: head.level - top + (titled ? 0 : 1),
      id: head.id,
    }));
    const own = files.length > 1 ? file : titled ? first.text : 'Top';
    return [{ file, line: 0, text: own, level: 0, id: '' }, ...inside];
  });
}

interface Props {
  sections: readonly Section[];
  /** Index of the one the reader is in. */
  now: number;
  /** Page of a section, from 1; undefined while the page scrolls. */
  pageOf: (section: Section) => number | undefined;
  onOpen: (section: Section) => void;
  phone: boolean;
}

/** The name of the section the page shows, and all others in a menu above it. */
export function SectionMenu({ sections, now, pageOf, onOpen, phone }: Props) {
  if (sections.length < 2) return null;
  return (
    <Menu
      label="Contents"
      worded
      className="sp-sections"
      button={(props) => (
        <button {...props} className="t-btn ghost sp-where" title="Contents">
          <span className="t-cut" dir="auto">
            {phone ? 'Contents' : (sections[now]?.text ?? 'Contents')}
          </span>
          <Icon name="up" size={14} />
        </button>
      )}
    >
      {sections.map((section, i) => (
        <MenuItem
          key={`${section.file} ${section.line} ${section.id}`}
          className={`sp-level-${Math.min(section.level, 3)}`}
          on={i === now}
          hint={pageOf(section)}
          title={section.text}
          onSelect={() => onOpen(section)}
        >
          {section.text}
        </MenuItem>
      ))}
    </Menu>
  );
}
