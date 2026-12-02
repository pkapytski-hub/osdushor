import { Navigate, Route, Routes, useSearchParams } from "react-router-dom";
import { AdminGuard } from "./AdminGuard";
import DashboardPage from "./DashboardPage";
import ResourceListPage from "./ResourceListPage";
import ResourceFormPage from "./ResourceFormPage";
import TournamentsAdminPage from "./TournamentsAdminPage";
import EventTournamentsPage from "./EventTournamentsPage";
import EventBoardPage from "./EventBoardPage";
import TournamentEditorPage from "./TournamentEditorPage";
import ConstructorPage from "@/pages/ConstructorPage";
import SettingsPage from "./SettingsPage";
import SeoAdminPage from "./SeoAdminPage";
import StaffPage from "./StaffPage";
import RatingsPage from "./RatingsPage";
import MessagesPage from "./MessagesPage";
import AuditPage from "./AuditPage";
import SecurityPage from "./SecurityPage";
import BackupsPage from "./BackupsPage";
import LoginPage from "./LoginPage";
import SetupPage from "./SetupPage";

/**
 * Старый адрес конструктора. Без турнира ведёт в список турниров, а с ?id=…
 * открывает турнир прежнего конструктора: такие турниры остаются доступными.
 */
function KonstruktorEntry() {
  const [params] = useSearchParams();
  return params.get("id") ? <ConstructorPage /> : <Navigate to="/admin/tournaments" replace />;
}

const RESOURCE_ROUTES = [
  "athletes",
  "news",
  "competitions",
  "achievements",
  "coaches",
  "gallery",
  "documents",
  "history",
  "locations",
  "schedule",
] as const;

export default function AdminApp() {
  return (
    <Routes>
      <Route path="login" element={<LoginPage />} />
      <Route path="setup" element={<SetupPage />} />
      <Route element={<AdminGuard />}>
        <Route index element={<DashboardPage />} />
        {RESOURCE_ROUTES.map((resource) => (
          <Route key={resource} path={resource} element={<ResourceListPage resourceKey={resource} />} />
        ))}
        {RESOURCE_ROUTES.map((resource) => (
          <Route key={`${resource}-new`} path={`${resource}/new`} element={<ResourceFormPage resourceKey={resource} />} />
        ))}
        {RESOURCE_ROUTES.map((resource) => (
          <Route key={`${resource}-edit`} path={`${resource}/:id`} element={<ResourceFormPage resourceKey={resource} />} />
        ))}
        <Route path="ratings" element={<RatingsPage />} />
        <Route path="events" element={<EventTournamentsPage />} />
        <Route path="events/:id" element={<EventBoardPage />} />
        <Route path="tournaments" element={<TournamentsAdminPage />} />
        <Route path="tournaments/new" element={<TournamentEditorPage />} />
        <Route path="tournaments/:id" element={<TournamentEditorPage />} />
        <Route path="konstruktor" element={<KonstruktorEntry />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="seo" element={<SeoAdminPage />} />
        <Route path="staff" element={<StaffPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="security" element={<SecurityPage />} />
        <Route path="backups" element={<BackupsPage />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
    </Routes>
  );
}
