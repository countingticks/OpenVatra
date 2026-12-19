import { SettingRow } from '@app/ui/SettingRow'

/** The model's file name, without ".gguf" and a split model's part number; a long one is cut at its end. */
export function FileNameRow({ file }: { file: string }): React.JSX.Element {
  return (
    <SettingRow label="File name">
      {/* As wide and padded as the model name's box, so the two texts line up. */}
      <span className="w-[300px] truncate px-2.5 text-right font-mono text-xs select-text" title={file}>
        {file}
      </span>
    </SettingRow>
  )
}
