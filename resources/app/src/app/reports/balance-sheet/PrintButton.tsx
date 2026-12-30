'use client';

export default function PrintButton() {
  function print() {
    const closed = Array.from(document.querySelectorAll<HTMLDetailsElement>('details:not([open])'));
    closed.forEach(row => row.open = true);
    window.addEventListener('afterprint', () => closed.forEach(row => row.open = false), { once: true });
    window.print();
  }
  return <button className="btn-secondary" onClick={print}>Print with notes</button>;
}
