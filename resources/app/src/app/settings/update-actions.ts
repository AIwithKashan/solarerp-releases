export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseDate: string;
  changelog: string[];
  downloadUrl?: string;
  patchUrl?: string;
  isUpToDate: boolean;
}
