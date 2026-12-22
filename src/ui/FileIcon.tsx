import { memo } from 'react';
import { basename, extname } from '../vfs/paths';
import { Icon } from './Icon';

interface Badge {
  text: string;
  color: string;
}

/**
 * File types wear a lens from the duck's sunglasses: straight on top, round
 * below, with the type's initials inside.
 */
const BADGES: Record<string, Badge> = {
  '.html': { text: '<>', color: '#ff8b3d' },
  '.htm': { text: '<>', color: '#ff8b3d' },
  '.css': { text: '#', color: '#8f9bff' },
  '.scss': { text: '#', color: '#ff93c4' },
  '.less': { text: '#', color: '#8f9bff' },
  '.js': { text: 'JS', color: '#fde20e' },
  '.mjs': { text: 'JS', color: '#fde20e' },
  '.cjs': { text: 'JS', color: '#fde20e' },
  '.jsx': { text: 'JX', color: '#ffe95c' },
  '.ts': { text: 'TS', color: '#62a5ff' },
  '.mts': { text: 'TS', color: '#62a5ff' },
  '.cts': { text: 'TS', color: '#62a5ff' },
  '.tsx': { text: 'TX', color: '#8cbeff' },
  '.py': { text: 'PY', color: '#45d3e6' },
  '.pyi': { text: 'PY', color: '#45d3e6' },
  '.sql': { text: 'SQ', color: '#bfa6ff' },
  '.php': { text: 'PH', color: '#a9a4ff' },
  '.c': { text: 'C', color: '#8fb0ff' },
  '.h': { text: 'H', color: '#8fb0ff' },
  '.cpp': { text: 'C+', color: '#74a0ff' },
  '.cc': { text: 'C+', color: '#74a0ff' },
  '.cxx': { text: 'C+', color: '#74a0ff' },
  '.hpp': { text: 'H+', color: '#74a0ff' },
  '.cs': { text: 'C#', color: '#c993ff' },
  '.java': { text: 'JV', color: '#ff9b70' },
  '.kt': { text: 'KT', color: '#d49bff' },
  '.kts': { text: 'KT', color: '#d49bff' },
  '.swift': { text: 'SW', color: '#ff8a5c' },
  '.rs': { text: 'RS', color: '#ff9a6e' },
  '.go': { text: 'GO', color: '#5edcf2' },
  '.rb': { text: 'RB', color: '#ff7f8b' },
  '.json': { text: '{}', color: '#d8cf86' },
  '.jsonc': { text: '{}', color: '#d8cf86' },
  '.md': { text: 'M', color: '#c4c2cf' },
  '.markdown': { text: 'M', color: '#c4c2cf' },
  '.xml': { text: '<>', color: '#ffb27a' },
  '.yaml': { text: 'Y', color: '#f2a3c0' },
  '.yml': { text: 'Y', color: '#f2a3c0' },
  '.toml': { text: 'T', color: '#d9b38c' },
  '.sh': { text: '$', color: '#a6e58f' },
  '.bash': { text: '$', color: '#a6e58f' },
  '.csv': { text: ',', color: '#9be3b0' },
  '.tsv': { text: ',', color: '#9be3b0' },
  '.txt': { text: 'T', color: '#a9a8b4' },
  '.log': { text: 'L', color: '#a9a8b4' },
  '.svg': { text: '◇', color: '#ffb27a' },
  '.wasm': { text: 'W', color: '#a08bff' },
};

const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp']);
const DATABASES = new Set(['.db', '.sqlite', '.sqlite3', '.db3']);
const ARCHIVES = new Set(['.zip', '.gz', '.tar', '.7z', '.rar']);

export function badgeFor(path: string): Badge | null {
  return BADGES[extname(path)] ?? null;
}

/** The badge of a file type, given with the dot: ".py". */
export function badgeForType(extension: string): Badge | null {
  return BADGES[extension] ?? null;
}

interface FileIconProps {
  path: string;
  size?: number;
}

export const FileIcon = memo(function FileIcon({ path, size = 17 }: FileIconProps) {
  const badge = badgeFor(path);
  if (badge) return <LanguageBadge text={badge.text} color={badge.color} size={size} />;

  const ext = extname(path);
  const name = basename(path).toLowerCase();
  const icon = IMAGES.has(ext)
    ? 'image'
    : DATABASES.has(ext)
      ? 'database'
      : ARCHIVES.has(ext)
        ? 'archive'
        : name.startsWith('license')
          ? 'shield'
          : 'file';
  return (
    <span style={{ display: 'inline-flex', color: 'var(--text-3)', flex: 'none' }}>
      <Icon name={icon} size={size} />
    </span>
  );
});

interface LanguageBadgeProps {
  text: string;
  color: string;
  size?: number;
}

export const LanguageBadge = memo(function LanguageBadge({
  text,
  color,
  size = 17,
}: LanguageBadgeProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      style={{ flex: 'none' }}
    >
      <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5h15a1 1 0 0 1 1 1V9a8.5 8.5 0 0 1-17 0V3.5Z" fill={color} />
      <text
        x="10"
        y={text.length === 1 ? 13.2 : 12.4}
        textAnchor="middle"
        fontFamily="var(--font-ui)"
        fontWeight={850}
        fontSize={text.length === 1 ? 11.5 : 9.4}
        letterSpacing={text.length === 1 ? 0 : -0.3}
        fill="#07071a"
      >
        {text}
      </text>
    </svg>
  );
});
