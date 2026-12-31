const STORAGE_KEY = 'arcade.selectedModuleId';

export function readSelectedModuleId(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeSelectedModuleId(moduleId: string | null) {
  try {
    if (moduleId) sessionStorage.setItem(STORAGE_KEY, moduleId);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access issues in private browsing.
  }
}
