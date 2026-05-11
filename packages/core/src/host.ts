export interface HostFile {
  path: string
  filename: string
  isHide: boolean
  isRecommand: boolean
  // Displable text
  title?: string
}

export abstract class Host {
  abstract getFiles (): Promise<HostFile[]>

  abstract getFileLink (file: HostFile): Promise<string>

  abstract getFilePath (file: HostFile): Promise<string>
}
