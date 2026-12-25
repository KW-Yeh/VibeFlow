import { Bell, Bot, FlaskConical, Library, Link2, Moon, Palette, SlidersHorizontal, Smartphone, type LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

export type SettingsCategory = 'general' | 'appearance' | 'notifications' | 'remote' | 'autonomous' | 'models' | 'accounts' | 'library' | 'experimental'

export interface SettingsCategoryDef {
  id: SettingsCategory
  label: string
  description: string
  icon: LucideIcon
}

export const SETTINGS_CATEGORIES: SettingsCategoryDef[] = [
  { id: 'general', label: '一般', description: '版本、Auto Mode 預設、工作站資料夾與 System Prompt。', icon: SlidersHorizontal },
  { id: 'appearance', label: '外觀', description: '背景圖與玻璃效果，改動立即生效。', icon: Palette },
  { id: 'notifications', label: '通知', description: '卡片到哪些階段時提醒你。', icon: Bell },
  { id: 'remote', label: '手機遠端', description: '用手機查看與操作這台電腦，開關立即生效。', icon: Smartphone },
  { id: 'autonomous', label: '下班派工', description: '同時執行數、額度等待與晨報。', icon: Moon },
  { id: 'models', label: '模型與 Agent', description: 'Claude Code 全螢幕、Jev 自動選擇與各 Agent CLI 的 model 清單。', icon: Bot },
  { id: 'accounts', label: '帳號連線', description: 'GitHub CLI 與 Atlassian（Jira）登入。', icon: Link2 },
  { id: 'library', label: 'Library', description: 'VibeFlow 自有的 skill / prompt / script，啟動任務時投遞給 Claude 與 Codex。', icon: Library },
  { id: 'experimental', label: '實驗功能', description: '還在試用的功能，開關立即生效。', icon: FlaskConical },
]

export function SettingsNav({
  categories,
  value,
  dirty,
  disabled,
  onChange,
}: {
  categories: SettingsCategoryDef[]
  value: SettingsCategory
  dirty: Partial<Record<SettingsCategory, boolean>>
  disabled?: boolean
  onChange: (next: SettingsCategory) => void
}) {
  return (
    <nav
      aria-label="設定分類"
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/70 px-3 py-2 md:w-48 md:flex-col md:overflow-x-visible md:overflow-y-auto md:border-r md:border-b-0 md:py-3"
    >
      {categories.map(({ id, label, icon: Icon }) => {
        const active = id === value
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            disabled={disabled && !active}
            onClick={() => onChange(id)}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
              active ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            )}
          >
            <Icon className="size-4 shrink-0" />
            <span className="flex-1 whitespace-nowrap">{label}</span>
            {dirty[id] && <span aria-label="有未儲存的變更" className="size-1.5 shrink-0 rounded-full bg-primary" />}
          </button>
        )
      })}
    </nav>
  )
}
