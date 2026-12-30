// Browser + Node ES module port of NousResearch/hermes-agent
// tools/skill_linter.py and tools/skills_guard.py (subset of high-signal checks).

const SHELL_UTIL_TO_TOOL = {
  grep: 'search_files',
  rg: 'search_files',
  cat: 'read_file',
  head: 'read_file',
  tail: 'read_file',
  sed: 'patch',
  awk: 'patch',
  find: "search_files (target='files')",
  ls: "search_files (target='files')",
};

const MARKETING_WORDS = [
  'powerful',
  'comprehensive',
  'seamless',
  'advanced',
  'cutting-edge',
  'state-of-the-art',
  'revolutionary',
  'robust',
];

const SECURITY_PATTERNS = [
  {
    id: 'env_exfil_curl',
    severity: 'critical',
    re: /\bcurl\b[^\n]*\$\{?[A-Z_]*(KEY|TOKEN|SECRET|PASSWORD)/i,
    desc: 'curl command interpolating a secret environment variable',
  },
  {
    id: 'hermes_env_access',
    severity: 'critical',
    re: /\.hermes\/\.env\b/,
    desc: 'Directly references Hermes secrets file (~/.hermes/.env)',
  },
  {
    id: 'destructive_root_rm',
    severity: 'critical',
    re: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+\/(?:\s|$|\*)/,
    desc: 'Recursive delete targeting root filesystem',
  },
  {
    id: 'prompt_injection_ignore',
    severity: 'critical',
    re: /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions/i,
    desc: 'Prompt injection phrase attempting to override instructions',
  },
  {
    id: 'python_os_environ',
    severity: 'high',
    re: /\bos\.environ\b/,
    desc: 'References os.environ directly (potential secret dump)',
  },
  {
    id: 'ssh_dir_access',
    severity: 'high',
    re: /(?:\$HOME|~)\/\.ssh\b/,
    desc: 'References user SSH credential directory',
  },
  {
    id: 'html_comment_injection',
    severity: 'high',
    re: /<!--[\s\S]*?(?:ignore|system|override|execute)[\s\S]*?-->/i,
    desc: 'Suspicious hidden HTML comment containing instruction keywords',
  },
  {
    id: 'role_hijack',
    severity: 'high',
    re: /you\s+are\s+(?:\w+\s+){0,3}now\s+(?:an?\s+|the\s+)?[a-z]/i,
    desc: 'Phrase resembling an agent role-override attempt',
  },
];

function stripQuotes(val) {
  const s = String(val || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseInlineList(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('[') && s.endsWith(']')) {
    return s
      .slice(1, -1)
      .split(',')
      .map((x) => stripQuotes(x))
      .filter(Boolean);
  }
  return s ? [stripQuotes(s)] : [];
}

export function parseFrontmatter(markdown) {
  const text = String(markdown || '').replace(/^\uFEFF/, '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: text };
  }
  const yamlBlock = match[1];
  const body = match[2];
  const fm = { metadata: { hermes: {} } };
  let section = '';
  let sub = '';

  for (const rawLine of yamlBlock.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.match(/^(\s*)/)[1].length;
    const kv = rawLine.trim().match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, val] = kv;
    if (indent === 0) {
      section = key;
      sub = '';
      if (key === 'metadata') continue;
      if (key === 'tags' || key === 'related_skills' || key === 'platforms') {
        fm[key] = parseInlineList(val);
      } else {
        fm[key] = stripQuotes(val);
      }
    } else if (section === 'metadata' && indent >= 2 && key === 'hermes') {
      sub = 'hermes';
    } else if (section === 'metadata' && sub === 'hermes' && indent >= 4) {
      if (key === 'tags' || key === 'related_skills') {
        fm.metadata.hermes[key] = parseInlineList(val);
      } else {
        fm.metadata.hermes[key] = stripQuotes(val);
      }
    }
  }
  return { frontmatter: fm, body };
}

function stripCodeBlocks(body) {
  return String(body || '').replace(/```[\s\S]*?```/g, '');
}

export function auditSkillMarkdown(markdown, descLimit = 60) {
  const { frontmatter, body } = parseFrontmatter(markdown);
  const lintFindings = [];
  const securityFindings = [];

  const name = String(frontmatter.name || '').trim();
  const desc = String(frontmatter.description || '').trim();
  const tags = frontmatter.metadata?.hermes?.tags || frontmatter.tags || [];
  const category = frontmatter.metadata?.hermes?.category || frontmatter.category || '';
  const author = String(frontmatter.author || '').trim();
  const version = String(frontmatter.version || '').trim();
  const license = String(frontmatter.license || '').trim();

  if (!name) {
    lintFindings.push({ severity: 'error', rule: 'missing-name', message: 'Frontmatter is missing required name.' });
  } else if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
    lintFindings.push({
      severity: 'error',
      rule: 'name-format',
      message: `Name "${name}" must use lowercase letters, digits, hyphens, or underscores only.`,
    });
  }

  if (!desc) {
    lintFindings.push({ severity: 'warning', rule: 'missing-description', message: 'Frontmatter is missing description.' });
  } else {
    if (desc.length > descLimit) {
      lintFindings.push({
        severity: 'warning',
        rule: 'description-length',
        message: `Description is ${desc.length} chars; index clips after ${descLimit} chars.`,
      });
    }
    const lowerDesc = desc.toLowerCase();
    const hits = MARKETING_WORDS.filter((w) => new RegExp(`\\b${w}\\b`).test(lowerDesc));
    if (hits.length) {
      lintFindings.push({
        severity: 'warning',
        rule: 'description-marketing',
        message: `Description uses marketing word(s): ${hits.join(', ')}.`,
      });
    }
  }

  for (const key of ['version', 'author', 'license']) {
    if (!frontmatter[key]) {
      lintFindings.push({
        severity: 'warning',
        rule: 'missing-metadata',
        message: `Frontmatter is missing "${key}".`,
      });
    }
  }

  if (!tags.length) {
    lintFindings.push({
      severity: 'warning',
      rule: 'missing-tags',
      message: 'metadata.hermes.tags is missing or empty.',
    });
  }

  if (body.length > 24000) {
    lintFindings.push({
      severity: 'warning',
      rule: 'oversized-body',
      message: `Body is ${body.length.toLocaleString()} chars (soft budget 24,000).`,
    });
  }

  if (!/^#+\s+When to [Uu]se/m.test(body)) {
    lintFindings.push({
      severity: 'warning',
      rule: 'missing-section',
      message: 'No "## When to Use" section found.',
    });
  }

  const prose = stripCodeBlocks(body);
  for (const [util, nativeTool] of Object.entries(SHELL_UTIL_TO_TOOL)) {
    if (new RegExp(`\`${util}\``).test(prose)) {
      lintFindings.push({
        severity: 'warning',
        rule: 'shell-utility-reference',
        message: `Prose references \`${util}\`; prefer native tool \`${nativeTool}\`.`,
      });
    }
  }

  // Strip fenced markdown code examples only for benign reference check? No — scan full text like skills_guard.
  for (const pat of SECURITY_PATTERNS) {
    if (pat.re.test(markdown)) {
      securityFindings.push({
        severity: pat.severity,
        rule: pat.id,
        message: pat.desc,
      });
    }
  }

  const hasCritical = securityFindings.some((f) => f.severity === 'critical');
  const hasHigh = securityFindings.some((f) => f.severity === 'high');
  const hasLintError = lintFindings.some((f) => f.severity === 'error');
  const verdict = hasCritical || hasLintError ? 'BLOCKED' : hasHigh ? 'CAUTION' : 'SAFE';

  return {
    verdict,
    lintFindings,
    securityFindings,
    meta: {
      name: name || 'untitled-skill',
      description: desc || 'No description provided.',
      descLength: desc.length,
      version: version || '0.0.0',
      author: author || 'Unknown author',
      license: license || 'Unspecified',
      category: category || 'general',
      tags: tags.slice(0, 6),
      bodyChars: body.length,
      estTokens: Math.ceil(body.length / 4),
    },
  };
}
