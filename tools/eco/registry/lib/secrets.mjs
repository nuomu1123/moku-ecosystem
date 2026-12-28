/**
 * secrets.mjs — 登记卡的秘密扫描（零依赖）。
 *
 * 目标：卡片、索引、地图、证据报告都是要进公开仓库的东西，绝不出现真实凭据。
 * 只报告「命中哪条规则、在哪个字段」，绝不回显命中的秘密原文。
 * 允许显式占位符：$VAR、${...}、<token>、TODO（写变量名而不是值）。
 */

export const SECRET_RULES = [
  {
    id: "github-token",
    label: "GitHub 访问令牌（gh[pousr]_ 形态）",
    pattern: /\bgh[pousr]_[A-Za-z0-9]{8,}/,
  },
  {
    id: "github-fine-grained",
    label: "GitHub fine-grained 令牌（github[_]pat[_] 形态）",
    pattern: /\bgithub[_]pat[_][A-Za-z0-9_]{8,}/,
  },
  {
    id: "api-key-sk",
    label: "API 密钥（s[k]- 形态）",
    pattern: /(?<![A-Za-z0-9])s[k]-(?:proj-|live-|test-)?[A-Za-z0-9_-]{10,}/,
  },
  {
    id: "private-key-pem",
    label: "PEM 私钥块",
    pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  },
  {
    id: "aws-access-key",
    label: "AWS Access Key ID",
    pattern: /(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])/,
  },
  {
    id: "slack-token",
    label: "Slack 令牌（xox?- 形态）",
    pattern: /(?<![A-Za-z0-9])xox[baprs]-[A-Za-z0-9-]{10,}/,
  },
  {
    id: "npm-token",
    label: "npm 令牌（np[m]_ 形态）",
    pattern: /\bnp[m]_[A-Za-z0-9]{20,}/,
  },
  {
    id: "bearer-token",
    label: "Bearer 明文令牌",
    pattern: /\bBearer[ \t]+(?!<|\$|TODO\b|[A-Z][A-Z0-9_]*\b)[A-Za-z0-9._~+/-]{24,}/,
  },
  {
    id: "url-credentials",
    label: "URL 内嵌凭据（user:pass@host）",
    pattern: /https?:\/\/[^\s/:@]+:[^\s/@]+@[^\s/]+/,
  },
  {
    id: "assignment-secret",
    label: "疑似凭据赋值（password/secret/api_key/access_token = 值）",
    pattern:
      /(?:password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*(?!\$|<|TODO\b|\[)[^\s"',;]{8,}/i,
  },
];

/**
 * 扫描一段文本。
 * @returns {{id: string, label: string}[]}
 */
export function scanText(text) {
  const findings = [];
  if (typeof text !== "string" || text.length === 0) return findings;
  for (const rule of SECRET_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      findings.push({ id: rule.id, label: rule.label });
    }
  }
  return findings;
}

/**
 * 扫描 JSON 结构里的所有字符串值，记录每个规则第一次命中的字段路径。
 * @returns {{id: string, label: string, path: string}[]}
 */
export function scanStructured(value) {
  const hits = new Map();
  const visit = (node, path) => {
    if (typeof node === "string") {
      for (const finding of scanText(node)) {
        if (!hits.has(finding.id)) hits.set(finding.id, { ...finding, path });
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        visit(child, `${path}.${key}`);
      }
    }
  };
  visit(value, "$");
  return [...hits.values()];
}
