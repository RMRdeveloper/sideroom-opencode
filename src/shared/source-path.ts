const TEST_DIRECTORY = /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|$)/;

const TEST_FILE =
  /(?:^|\/)(?:test_[\w.-]*\.py|[\w.-]*[._](?:test|spec)\.[\w.-]+|[\w.-]*(?:Test|Tests)\.java)$/;

const SOURCE_FILE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx|go|java|php|pyi?|rs)$/i;

export function isTestPath(path: string): boolean {
  const normalized = path.replaceAll('\\', '/');
  return TEST_DIRECTORY.test(normalized) || TEST_FILE.test(normalized);
}

export function isSourcePath(path: string): boolean {
  return SOURCE_FILE.test(path.replaceAll('\\', '/'));
}

export function isCodePath(path: string): boolean {
  return isSourcePath(path) || isTestPath(path);
}
