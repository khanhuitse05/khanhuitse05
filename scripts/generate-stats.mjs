import fs from 'node:fs/promises';
import path from 'node:path';

const TOKEN = process.env.GITHUB_TOKEN;
const USERNAME = process.env.GITHUB_USERNAME || 'khanhuitse05';

if (!TOKEN) {
  console.error('Error: GITHUB_TOKEN environment variable is required.');
  process.exit(1);
}

const EXCLUDED_LANGUAGES = new Set([
  'HTML',
  'CSS',
  'SCSS',
  'Sass',
  'Less',
  'ShaderLab',
  'Haxe',
  'Smalltalk',
  'Makefile',
  'CMake',
  'Batchfile',
  'Dockerfile',
  'PLpgSQL',
  'TSQL',
  'HLSL',
  'GLSL',
]);

const THEMES = {
  dark: {
    bg: '#0d1117',
    panel: '#161b22',
    border: '#30363d',
    divider: '#21262d',
    text: '#e6edf3',
    muted: '#8b949e',
    accent: '#10b981',
    accentHighlight: '#34d399',
    accentTintOpacity: '0.12',
  },
  light: {
    bg: '#ffffff',
    panel: '#f6f8fa',
    border: '#d0d7de',
    divider: '#e5e7eb',
    text: '#1f2328',
    muted: '#57606a',
    accent: '#059669',
    accentHighlight: '#047857',
    accentTintOpacity: '0.10',
  },
};

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function graphql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'khanhuitse05-profile-stats-generator',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GraphQL error ${res.status}: ${body}`);
  }

  const json = await res.json();
  if (json.errors && json.errors.length > 0) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  return json.data;
}

async function fetchStats(username) {
  const query = `
    query UserStats($login: String!, $cursor: String) {
      user(login: $login) {
        followers {
          totalCount
        }
        originalRepos: repositories(
          privacy: PUBLIC
          ownerAffiliations: OWNER
          isFork: false
          first: 100
          after: $cursor
        ) {
          totalCount
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            name
            stargazerCount
            forkCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
        contributionsCollection {
          contributionCalendar {
            totalContributions
          }
        }
      }
    }
  `;

  let cursor = null;
  let hasNextPage = true;
  let userMeta = null;
  const repoNodes = [];

  while (hasNextPage) {
    const data = await graphql(query, { login: username, cursor });
    const user = data.user;
    if (!user) {
      throw new Error(`User "${username}" not found.`);
    }

    if (!userMeta) {
      userMeta = {
        followers: user.followers.totalCount,
        originalReposCount: user.originalRepos.totalCount,
        contributionsLastYear: user.contributionsCollection.contributionCalendar.totalContributions,
      };
    }

    repoNodes.push(...user.originalRepos.nodes);
    hasNextPage = user.originalRepos.pageInfo.hasNextPage;
    cursor = user.originalRepos.pageInfo.endCursor;
  }

  let totalStars = 0;
  let totalForks = 0;
  const langMap = new Map();

  for (const repo of repoNodes) {
    totalStars += repo.stargazerCount;
    totalForks += repo.forkCount;

    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      if (EXCLUDED_LANGUAGES.has(name)) continue;
      const existing = langMap.get(name) || {
        name,
        size: 0,
        color: edge.node.color || null,
      };
      existing.size += edge.size;
      if (!existing.color && edge.node.color) {
        existing.color = edge.node.color;
      }
      langMap.set(name, existing);
    }
  }

  const topLangsRaw = [...langMap.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 6);

  const topLangsTotal = topLangsRaw.reduce((sum, l) => sum + l.size, 0) || 1;
  const topLanguages = topLangsRaw.map((l) => ({
    name: l.name,
    color: l.color || '#10b981',
    size: l.size,
    percent: (l.size / topLangsTotal) * 100,
  }));

  return {
    username,
    totalStars,
    totalForks,
    originalRepos: repoNodes.length || userMeta.originalReposCount,
    contributionsLastYear: userMeta.contributionsLastYear,
    followers: userMeta.followers,
    topLanguages,
  };
}

function renderStatsSvg(stats, mode) {
  const t = THEMES[mode];
  const metrics = [
    { label: 'Total Stars', value: stats.totalStars.toLocaleString('en-US'), accent: true },
    { label: 'Total Forks', value: stats.totalForks.toLocaleString('en-US'), accent: false },
    { label: 'Original Repos', value: stats.originalRepos.toLocaleString('en-US'), accent: false },
    { label: 'Contributions (12m)', value: stats.contributionsLastYear.toLocaleString('en-US'), accent: false },
    { label: 'Followers', value: stats.followers.toLocaleString('en-US'), accent: false },
  ];

  // Top hero highlight box + 2x2 metric grid
  const hero = metrics[0];
  const grid = metrics.slice(1);

  const gridCells = grid
    .map((m, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 20 + col * 204;
      const y = 96 + row * 40;
      return `
      <g transform="translate(${x}, ${y})">
        <rect x="0" y="0" width="196" height="33" rx="7" fill="${t.panel}" stroke="${t.divider}" stroke-width="1" />
        <text x="12" y="21" font-family="${SANS}" font-size="11.5" fill="${t.muted}">${escapeXml(m.label)}</text>
        <text x="184" y="21.5" text-anchor="end" font-family="${MONO}" font-size="13" font-weight="600" fill="${t.text}">${escapeXml(m.value)}</text>
      </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 200" width="440" height="200" role="img" aria-label="GitHub Overview for ${escapeXml(stats.username)}">
  <rect x="0.5" y="0.5" width="439" height="199" rx="12" fill="${t.bg}" stroke="${t.border}" stroke-width="1" />

  <!-- Header -->
  <circle cx="26" cy="26" r="4.5" fill="${t.accent}" />
  <text x="38" y="30" font-family="${SANS}" font-size="14" font-weight="600" fill="${t.text}">GitHub Overview</text>
  <text x="420" y="30" text-anchor="end" font-family="${MONO}" font-size="11.5" fill="${t.muted}">@${escapeXml(stats.username)}</text>
  <line x1="20" y1="42" x2="420" y2="42" stroke="${t.divider}" stroke-width="1" />

  <!-- Highlight row: Total Stars -->
  <g transform="translate(20, 52)">
    <rect x="0" y="0" width="400" height="36" rx="8" fill="${t.accent}" fill-opacity="${t.accentTintOpacity}" stroke="${t.accent}" stroke-opacity="0.32" stroke-width="1" />
    <text x="14" y="22.5" font-family="${SANS}" font-size="12.5" font-weight="600" fill="${t.text}">★ ${escapeXml(hero.label)}</text>
    <text x="386" y="23" text-anchor="end" font-family="${MONO}" font-size="16" font-weight="700" fill="${t.accentHighlight}">${escapeXml(hero.value)}</text>
  </g>

  <!-- 2x2 Metrics Grid -->
  ${gridCells}

  <!-- Footer -->
  <text x="420" y="187" text-anchor="end" font-family="${MONO}" font-size="10" fill="${t.muted}">Auto-updated daily</text>
</svg>
`;
}

function renderLangsSvg(stats, mode) {
  const t = THEMES[mode];
  const barWidth = 400;
  let currentX = 0;

  const segments = stats.topLanguages
    .map((lang, idx) => {
      const isLast = idx === stats.topLanguages.length - 1;
      const w = isLast ? Math.max(0, barWidth - currentX) : (lang.percent / 100) * barWidth;
      const rect = `<rect x="${currentX.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="10" fill="${escapeXml(lang.color)}" />`;
      currentX += w;
      return rect;
    })
    .join('\n      ');

  const legendItems = stats.topLanguages
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 20 + col * 206;
      const y = 92 + row * 28;
      const pct = `${lang.percent.toFixed(1)}%`;

      return `
    <g transform="translate(${x}, ${y})">
      <circle cx="6" cy="8" r="4.5" fill="${escapeXml(lang.color)}" />
      <text x="18" y="12" font-family="${SANS}" font-size="12.5" font-weight="500" fill="${t.text}">${escapeXml(lang.name)}</text>
      <text x="194" y="12" text-anchor="end" font-family="${MONO}" font-size="11.5" fill="${t.muted}">${escapeXml(pct)}</text>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 200" width="440" height="200" role="img" aria-label="Top Languages for ${escapeXml(stats.username)}">
  <defs>
    <clipPath id="langBarClip-${mode}">
      <rect x="0" y="0" width="${barWidth}" height="10" rx="5" />
    </clipPath>
  </defs>

  <rect x="0.5" y="0.5" width="439" height="199" rx="12" fill="${t.bg}" stroke="${t.border}" stroke-width="1" />

  <!-- Header -->
  <circle cx="26" cy="26" r="4.5" fill="${t.accent}" />
  <text x="38" y="30" font-family="${SANS}" font-size="14" font-weight="600" fill="${t.text}">Top Languages</text>
  <text x="420" y="30" text-anchor="end" font-family="${MONO}" font-size="11.5" fill="${t.muted}">Public Repos</text>
  <line x1="20" y1="42" x2="420" y2="42" stroke="${t.divider}" stroke-width="1" />

  <!-- Stacked Language Progress Bar -->
  <g transform="translate(20, 58)">
    <rect x="0" y="0" width="${barWidth}" height="10" rx="5" fill="${t.panel}" />
    <g clip-path="url(#langBarClip-${mode})">
      ${segments}
    </g>
  </g>

  <!-- 2-column x 3-row Legend -->
  ${legendItems}

  <!-- Footer -->
  <text x="420" y="187" text-anchor="end" font-family="${MONO}" font-size="10" fill="${t.muted}">Across ${escapeXml(stats.originalRepos)} original repos</text>
</svg>
`;
}

async function main() {
  const stats = await fetchStats(USERNAME);
  const assetsDir = path.resolve(process.cwd(), 'assets');
  await fs.mkdir(assetsDir, { recursive: true });

  await Promise.all([
    fs.writeFile(path.join(assetsDir, 'stats-dark.svg'), renderStatsSvg(stats, 'dark'), 'utf8'),
    fs.writeFile(path.join(assetsDir, 'stats-light.svg'), renderStatsSvg(stats, 'light'), 'utf8'),
    fs.writeFile(path.join(assetsDir, 'langs-dark.svg'), renderLangsSvg(stats, 'dark'), 'utf8'),
    fs.writeFile(path.join(assetsDir, 'langs-light.svg'), renderLangsSvg(stats, 'light'), 'utf8'),
  ]);

  console.log('Generated SVG stats:', {
    username: stats.username,
    totalStars: stats.totalStars,
    totalForks: stats.totalForks,
    originalRepos: stats.originalRepos,
    contributionsLastYear: stats.contributionsLastYear,
    followers: stats.followers,
    topLanguages: stats.topLanguages.map((l) => `${l.name} (${l.percent.toFixed(1)}%)`),
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
