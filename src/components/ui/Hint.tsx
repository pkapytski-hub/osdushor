import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Подсказка к заголовку колонки: маленький значок «?», по наведению или
 * нажатию открывается короткий текст. Панель стоит поверх таблицы, чтобы
 * её не срезала прокрутка внутри карточки.
 */
export function Hint({
  text,
  label,
  className,
}: {
  text: string;
  label: string;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function show() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 250;
    const left = Math.min(Math.max(8, rect.left - width + rect.width), window.innerWidth - width - 8);
    setPos({ top: rect.bottom + 8, left });
    setOpen(true);
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={() => setOpen(false)}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={() => (open ? setOpen(false) : show())}
        className={cn(
          "inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-current text-[9px] font-bold leading-none align-middle opacity-70 transition-opacity hover:opacity-100",
          className,
        )}
      >
        ?
      </button>
      {open && pos && (
        <>
          <div className="fixed inset-0 z-[79]" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            id={id}
            role="tooltip"
            style={{ top: pos.top, left: pos.left, width: 250 }}
            className="fixed z-[80] rounded-lg border border-navy-100 bg-white p-2.5 text-left text-[11px] leading-snug font-normal text-navy-800 shadow-lg"
          >
            {text}
          </div>
        </>
      )}
    </>
  );
}

/** Одинаковый текст подсказки к колонке «Соотн» на сайте и в админке. */
export const SETS_RATIO_HINT =
  "Считается, когда трое и более участников набрали равные очки. Берутся только встречи между ними: выигранные партии делятся на проигранные. «∞» — все партии в этих встречах выиграны, проигранных нет.";

/** Значок подсказки к заголовку «Соотн». */
export function SetsRatioHint({ className }: { className?: string }) {
  return <Hint text={SETS_RATIO_HINT} label="Как считается соотношение партий" className={className} />;
}
