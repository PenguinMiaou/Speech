import { useTranslation } from 'react-i18next'
import { motion } from 'framer-motion'
import { Check, Loader2 } from 'lucide-react'
import { useEffect } from 'react'
import { useAppStore } from '../../stores/appStore'
import { spring } from '../../lib/animations'

/** The dictated text being typed out, or, once it is all typed, that it is done: said for a
 * moment, then the capsule goes back to rest. */
export function CapsuleComplete({ typing = false }: { typing?: boolean }) {
  const { t } = useTranslation()
  const resetRecording = useAppStore((s) => s.resetRecording)
  const setCapsuleDone = useAppStore((s) => s.setCapsuleDone)

  useEffect(() => {
    if (typing) return
    const timer = setTimeout(() => {
      resetRecording()
      setCapsuleDone(false)
    }, 1200)
    return () => clearTimeout(timer)
  }, [typing, resetRecording, setCapsuleDone])

  return (
    <motion.div className="relative z-10 flex items-center gap-1.5 h-9 px-3">
      {typing ? (
        <Loader2 size={14} className="animate-spin text-white" />
      ) : (
        <motion.div
          initial={{ scale: 0, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={spring.smooth}
        >
          <Check size={14} className="text-white" />
        </motion.div>
      )}
      <span className="text-[11px] text-white font-medium">
        {t(typing ? 'capsule.typing' : 'capsule.done')}
      </span>
    </motion.div>
  )
}
