/** The two steps of every import, laid out like Import leads: download the template, then choose (or drop) the filled file. */

import { useRef, useState, type ReactNode } from 'react'
import { IconCheck, IconDownload, IconUpload } from './Icons'
import '../styles/crm.css'

export default function ImportSteps({ onTemplate, onFile, onReset, fileName, count, accept = '.xlsx,.csv,text/csv', children }: {
  onTemplate: () => void
  onFile: (file: File) => void
  onReset?: () => void
  fileName: string
  count: number
  accept?: string
  children?: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  return (
    <div className="crm">
      <div className="ei li">
        <div className="ei-steps">
          <div className="ei-step">
            <span className="ei-step-num">1</span>
            <div className="ei-step-body">
              <b>Download the template</b>
              <span>The columns to fill, with one example row.</span>
            </div>
            <button type="button" className="btn btn-sm" onClick={onTemplate}>
              <IconDownload size={14} /> Template
            </button>
          </div>

          <div
            className={`ei-step li-drop${dragging ? ' is-over' : ''}${fileName ? ' has-file' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              const file = e.dataTransfer.files?.[0]
              if (file) onFile(file)
            }}
          >
            <span className="ei-step-num">{fileName ? <IconCheck size={14} /> : 2}</span>
            <div className="ei-step-body">
              <b>{fileName || 'Choose the filled file'}</b>
              <span>{fileName ? `${count} row${count === 1 ? '' : 's'} read` : 'Drop an Excel or .csv file here, or browse for it.'}</span>
            </div>
            {fileName && onReset && <button type="button" className="btn btn-sm" onClick={onReset}>Remove</button>}
            <button type="button" className="btn btn-sm" onClick={() => input.current?.click()}>
              <IconUpload size={14} /> {fileName ? 'Change' : 'Choose file'}
            </button>
            <input ref={input} type="file" accept={accept} hidden
              onChange={(e) => { const file = e.target.files?.[0]; if (file) onFile(file); e.target.value = '' }} />
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}
