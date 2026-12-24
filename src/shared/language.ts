export const LANGUAGE = {
  typescript: 'typescript',
  javascript: 'javascript',
  go: 'go',
  java: 'java',
  php: 'php',
  python: 'python',
  rust: 'rust',
  generic: 'generic',
} as const;

export type LanguageId = (typeof LANGUAGE)[keyof typeof LANGUAGE];

export function languageForPath(path: string): LanguageId {
  const normalized = path.replaceAll('\\', '/').toLowerCase();
  const separator = normalized.lastIndexOf('/');
  const fileName = normalized.slice(separator + 1);
  if (isTypeScript(fileName)) {
    return LANGUAGE.typescript;
  }
  if (isJavaScript(fileName)) {
    return LANGUAGE.javascript;
  }
  if (fileName.endsWith('.go')) {
    return LANGUAGE.go;
  }
  if (fileName.endsWith('.java')) {
    return LANGUAGE.java;
  }
  if (fileName.endsWith('.php')) {
    return LANGUAGE.php;
  }
  if (fileName.endsWith('.py') || fileName.endsWith('.pyi')) {
    return LANGUAGE.python;
  }
  if (fileName.endsWith('.rs')) {
    return LANGUAGE.rust;
  }
  return LANGUAGE.generic;
}

function isTypeScript(fileName: string): boolean {
  return (
    fileName.endsWith('.ts') ||
    fileName.endsWith('.tsx') ||
    fileName.endsWith('.mts') ||
    fileName.endsWith('.cts')
  );
}

function isJavaScript(fileName: string): boolean {
  return (
    fileName.endsWith('.js') ||
    fileName.endsWith('.jsx') ||
    fileName.endsWith('.mjs') ||
    fileName.endsWith('.cjs')
  );
}
