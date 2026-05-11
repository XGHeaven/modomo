export abstract class Downloader<UID = unknown> {
  abstract downloadFile (url: string, dest: string): Promise<UID>
  abstract getDownloadStatus (id: UID): Promise<any>
}
