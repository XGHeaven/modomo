import { File } from './file'

export abstract class FileSystem {
  abstract exists (file: string): Promise<boolean>
  abstract stat (file: string): Promise<File | null>
  abstract mkdir (dir: string): Promise<void>
  abstract readDir (dir: string): Promise<string[]>
  abstract readFile (file: string): Promise<string>
  abstract writeFile (file: string, content: string): Promise<void>
  abstract linkFile (file: string, link: string): Promise<void>
}
