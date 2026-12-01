import { Hash, Lock } from 'lucide-react'
import { useBoard } from '../data/board.ts'
import { isPrivate } from '../data/derive.ts'

/** A channel's sign: a lock for one that's closed to everyone its grants don't name. */
export function ChannelIcon({ channel, size, strokeWidth }: { channel: string; size: number; strokeWidth?: number }) {
  const { grants } = useBoard()
  const Icon = grants.is === 'here' && isPrivate(channel, grants.items) ? Lock : Hash
  return <Icon size={size} {...(strokeWidth ? { strokeWidth } : {})} {...(Icon === Lock ? { 'aria-label': 'Private' } : {})} />
}
