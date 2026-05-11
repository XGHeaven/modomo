import { Host, HostFile } from '../host'

interface CivitaiHostFile extends HostFile {
  rawFile: any
  rawVersion: any
}

export class CivitaiHost extends Host {
  private metadata: any

  constructor (public modelId: number) {
    super()
  }

  request () {

  }

  async getFiles (): Promise<HostFile[]> {
    const resp = await fetch(`https://civitai.com/api/v1/models/${this.modelId}`)
    const metadata = this.metadata = (await resp.json()) as any
    const modelVersions: any[] = metadata.modelVersions
    const files: HostFile[] = []
    for (const version of modelVersions) {
      for (const file of version.files) {
        const hostFile: CivitaiHostFile = {
          path: `${version.id}/${file.name}`,
          filename: file.name,
          isHide: false,
          isRecommand: !!file.primary,
          rawFile: file,
          rawVersion: version,
          title: `${version.name}`
        }
        files.push(hostFile)
      }
    }
    return files
  }

  async getFileLink (file: HostFile): Promise<string> {
    return (file as CivitaiHostFile).rawFile.downloadUrl
  }

  async getFilePath (file: HostFile): Promise<string> {
    return `/civitai/${this.modelId}/${file.path}`
  }
}
