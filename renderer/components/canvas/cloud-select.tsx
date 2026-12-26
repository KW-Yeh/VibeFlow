import { sameCloud } from '../../../packages/core/src/canvas'
import { Select } from '@/components/ui/select'
import type { CloudEnvironment } from '@/lib/types'

export const AGENT_LABELS: Record<CloudEnvironment['agent'], string> = { claude: 'Claude', codex: 'Codex' }

const MANAGE = 'manage'
const keyOf = (e: CloudEnvironment) => `${e.agent}:${e.id}`

/** 執行位置: this computer or one of the person's cloud environments. */
export function CloudSelect({ value, environments = [], onChange, onManage, disabled, className }: {
  value: CloudEnvironment | null | undefined
  environments: readonly CloudEnvironment[] | undefined
  onChange: (next: CloudEnvironment | null) => void
  /** Offers the way to the list of environments. */
  onManage?: () => void
  disabled?: boolean
  className?: string
}) {
  // One taken off the list since still says where the task goes.
  const known = value && !environments.some((e) => sameCloud(e, value)) ? [...environments, value] : environments
  return (
    <Select
      aria-label="執行位置"
      title="執行位置"
      value={value ? keyOf(value) : ''}
      disabled={disabled}
      className={className}
      onChange={(next) => {
        if (next === MANAGE) onManage?.()
        else onChange(known.find((e) => keyOf(e) === next) ?? null)
      }}
      options={[
        { value: '', label: '在本機執行' },
        ...known.map((e) => ({ value: keyOf(e), label: `雲端：${e.name}`, title: `${AGENT_LABELS[e.agent]} · ${e.id}` })),
        ...(onManage ? [{ value: MANAGE, label: environments.length ? '管理雲端環境…' : '加入雲端環境…' }] : []),
      ]}
    />
  )
}
