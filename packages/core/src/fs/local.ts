import { FileSystem } from './fs'
import * as fs from 'fs'
import * as path from 'path'
import { File } from './file'

export class LocalFileSystem extends FileSystem {
  constructor (public rootDir: string) {
    super()
  }

  override async exists (file: string): Promise<boolean> {
    return fs.promises.stat(path.join(this.rootDir, file)).then(() => true, () => false)
  }

  override async stat (file: string): Promise<File | null> {
    try {
      const stat = await fs.promises.stat(path.join(this.rootDir, file))
      return {
        type: stat.isDirectory() ? 'dir' : 'file',
        flags: stat.mode,
      }
    } catch (e) {
      return null
    }
  }

  override readDir (dir: string): Promise<string[]> {
    return fs.promises.readdir(path.join(this.rootDir, dir))
  }

  override readFile (file: string): Promise<string> {
    return fs.promises.readFile(path.join(this.rootDir, file), 'utf8')
  }

  override async mkdir (dir: string): Promise<void> {
    await fs.promises.mkdir(path.join(this.rootDir, dir), { recursive: true })
  }

  async linkFile (file: string, link: string, isHard: boolean = false): Promise<void> {
    if (isHard) {
      await fs.promises.link(link, file)
    } else {
      await fs.promises.symlink(file, link)
    }
  }

  writeFile (file: string, content: string): Promise<void> {
    return fs.promises.writeFile(path.join(this.rootDir, file), content)
  }
}
