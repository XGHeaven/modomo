import * as React from 'react'
import { cn } from '../../lib/utils'

interface TabsProps {
  value: string
  onValueChange: (value: string) => void
  items: Array<{ value: string; label: string }>
}

export function Tabs ({ value, onValueChange, items }: TabsProps) {
  return (
    <div className='flex flex-wrap gap-1 rounded-md bg-muted p-1'>
      {items.map((item) => (
        <button
          key={item.value}
          type='button'
          className={cn(
            'h-8 rounded px-3 text-sm font-medium text-muted-foreground transition-colors',
            value === item.value && 'bg-card text-foreground shadow-sm'
          )}
          onClick={() => onValueChange(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
