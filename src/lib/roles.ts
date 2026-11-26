import type { StaffRole } from "./types";

// Подписи ролей — в одном месте, чтобы панель не расходилась в названиях.
export const ROLE_LABELS: Record<StaffRole, string> = {
  admin: "Администратор",
  editor: "Редактор",
  organizer: "Организатор",
  viewer: "Наблюдатель",
};

// Чем роль занимается. Показывается в выпадающем списке «Доступы».
export const ROLE_HINTS: Record<StaffRole, string> = {
  admin: "полный доступ",
  editor: "контент",
  organizer: "турниры",
  viewer: "только чтение",
};

// Порядок в списке: от меньших прав к большим.
export const ROLE_ORDER: StaffRole[] = ["viewer", "editor", "organizer", "admin"];
