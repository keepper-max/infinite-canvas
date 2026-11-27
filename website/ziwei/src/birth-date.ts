// Native year typing and month/day selects avoid paging through years of calendars.
export function birthDateControl(root: HTMLElement) {
  const year = root.querySelector<HTMLInputElement>("#birth-year")!;
  const month = root.querySelector<HTMLSelectElement>("#birth-month")!;
  const day = root.querySelector<HTMLSelectElement>("#birth-day")!;
  const hint = root.querySelector<HTMLElement>("#birth-date-hint")!;
  const defaultHint = hint.textContent!;
  const options = (select: HTMLSelectElement, count: number, unit: string) => {
    select.replaceChildren(new Option(`选择${unit}`, ""));
    for (let value = 1; value <= count; value++)
      select.add(new Option(`${value}${unit}`, String(value).padStart(2, "0")));
  };
  options(month, 12, "月");
  function updateDays() {
    const selected = day.value;
    let count = 31;
    if (/^\d{4}$/.test(year.value) && month.value) {
      const date = new Date(0);
      date.setUTCFullYear(Number(year.value), Number(month.value), 0);
      count = date.getUTCDate();
    }
    options(day, count, "日");
    day.value = selected;
    if (selected && !day.value)
      hint.textContent = "当前年月没有原先选择的日期，请重新选择日。";
    else if (day.value) hint.textContent = defaultHint;
  }
  // Run before form-level input/change listeners read the complete date.
  root.addEventListener("input", updateDays);
  root.addEventListener("change", updateDays);
  updateDays();
  return {
    get() {
      const values = [year.value.trim(), month.value, day.value];
      return values.some(Boolean) ? values.join("-") : "";
    },
    set(value: string) {
      const [y = "", m = "", d = ""] = value.split("-");
      year.value = y;
      month.value = m;
      updateDays();
      day.value = d;
      hint.textContent = defaultHint;
    },
  };
}
