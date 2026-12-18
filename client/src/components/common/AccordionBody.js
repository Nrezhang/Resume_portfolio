import React from 'react';
import '../../styles/accordion.css';

// Keep nested disclosure state and deep-link targets mounted while closing.
export default function AccordionBody({ open, animate = true, children, ...props }) {
  return (
    <div {...props} className="accordion-body" hidden={!open} inert={open ? undefined : ''}
      aria-hidden={open ? undefined : true} data-animate={animate}>
      <div className="accordion-clip">{children}</div>
    </div>
  );
}
