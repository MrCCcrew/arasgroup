"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * أي رابط فيه ?focus=<اسم الحقل> (زي روابط "تحديث البيانات" في تنبيهات الانتهاء)
 * يستنى الحقل يظهر في الصفحة (حتى لو جوه نافذة بتتفتح بعد التحميل)، وبعدين
 * يعمل scroll ليه ويحط عليه المؤشر ويلوّنه لحظات علشان يبان هو اللي محتاج تحديث.
 */
export function FocusFromUrl() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const focus = searchParams.get("focus");

  useEffect(() => {
    if (!focus || !/^[A-Za-z0-9_-]+$/.test(focus)) return;
    let done = false;
    const find = () => {
      // لو فيه نافذة مفتوحة ندوّر جوّاها الأول
      const modals = Array.from(document.querySelectorAll<HTMLElement>(".fixed.inset-0"));
      for (const modal of modals.reverse()) {
        const el = modal.querySelector<HTMLElement>(`[name="${focus}"]`);
        if (el) return el;
      }
      return document.querySelector<HTMLElement>(`[name="${focus}"], #${focus}, [data-focus="${focus}"]`);
    };
    const apply = (el: HTMLElement) => {
      done = true;
      observer.disconnect();
      window.clearTimeout(timer);
      // نستنى لحظة علشان النموذج يتملي بالبيانات قبل ما نحط المؤشر
      window.setTimeout(() => {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.focus({ preventScroll: true });
        const box = (el.closest("div") as HTMLElement | null) ?? el;
        box.classList.add("focus-target-flash");
        window.setTimeout(() => box.classList.remove("focus-target-flash"), 4000);
      }, 250);
    };
    const tryFind = () => {
      if (done) return;
      const el = find();
      if (el) apply(el);
    };
    const observer = new MutationObserver(tryFind);
    observer.observe(document.body, { childList: true, subtree: true });
    const timer = window.setTimeout(() => observer.disconnect(), 15000);
    tryFind();
    return () => {
      done = true;
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [focus, pathname]);

  return null;
}
