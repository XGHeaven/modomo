import { RepoDesignation, fileDownloadInfo, listFiles } from '@huggingface/hub'
import { Host, HostFile } from '../host'
import * as path from 'path'

const HUB_URL = 'https://huggingface.co'

const skippedFileRegexp = [
  /\.md$/,
  /^\./,
  /\.(png|jpg|jpeg)$/,
]

export class HuggingFaceHost extends Host {
  repo: RepoDesignation
  constructor (public model: string) {
    super()
    this.repo = {
      type: 'model',
      name: model
    }
  }

  async getFiles (): Promise<HostFile[]> {
    const files: HostFile[] = []
    for await (const file of listFiles({
      repo: this.repo,
      recursive: true
    })) {
      if (file.type === 'directory') {
        continue
      }
      const filename = path.basename(file.path)
      const isHideFile = filename[0] === '.'

      files.push({
        path: file.path,
        filename,
        isHide: isHideFile,
        isRecommand: !isHideFile && !skippedFileRegexp.some(reg => reg.test(filename))
      })
    }

    return files
  }

  async getFileLink (file: HostFile): Promise<string> {
    const info = await fileDownloadInfo({ repo: this.repo, path: file.path })
    let downloadLink: string
    if (info?.downloadLink) {
      downloadLink = info.downloadLink
    } else {
      downloadLink = `${HUB_URL}/${this.model}/raw/main/${file.path}`
    }

    return downloadLink
  }

  async getFilePath (file: HostFile): Promise<string> {
    return `/huggingface/${this.model}/${file.path}`
  }
}
