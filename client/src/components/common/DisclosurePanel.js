import React, { useEffect, useRef } from 'react';
import { motion, useIsPresent, useReducedMotion } from 'motion/react';

// AnimatePresence keeps the closing panel mounted. Release its controls immediately.
export default function DisclosurePanel({ id, floating = false, children, ...props }) {
  const panel = useRef(null);
  const present = useIsPresent();
  const reduce = useReducedMotion();
  const closed = floating
    ? { opacity: 0, y: 6, clipPath: 'inset(12% 0 0 round 14px)' }
    : { opacity: 0, height: 0, clipPath: 'inset(0 0 100% 0)' };
  const open = floating
    ? { opacity: 1, y: 0, clipPath: 'inset(0 round 14px)' }
    : { opacity: 1, height: 'auto', clipPath: 'inset(0)' };

  useEffect(() => {
    if (present) panel.current?.querySelector('button, a')?.focus();
  }, [present]);

  return <motion.section {...props} ref={panel} id={present ? id : undefined}
    aria-hidden={present ? undefined : true} inert={present ? undefined : ''}
    initial={reduce ? false : closed} animate={open} exit={closed}
    transition={{ duration: reduce ? 0 : 0.17, ease: [0.2, 0.8, 0.2, 1] }}>
    {children}
  </motion.section>;
}
