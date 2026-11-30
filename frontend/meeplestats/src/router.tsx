import { createBrowserRouter } from "react-router";
import { ReactNode } from "react";
import Layout from "./components/Layout";
import IndexPage from "./pages/IndexPage";
import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import LogMatchPage from "./pages/LogMatchPage";
import Wishlist from "./pages/WishListPage";
import MatchHistoryPage from "./pages/MatchHistoryPage";
import GamesPage from "./pages/GamesPage";
import MatchUtilityPage from "./pages/MatchUtilityPage";
import RulebooksPage from "./pages/RulebooksPage";
import RulebookChatPage from "./pages/RulebookChatPage";
import NotFoundPage from "./pages/NotFoundPage";
import ScoreSheetCreator from "./pages/ScoreSheetCreator";
import ScoreSheet from "./pages/ScoreSheet";
import ProtectedRoute from "./components/ProtectedRoute";
import PublicOnlyRoute from "./components/PublicOnlyRoute";

const protect = (element: ReactNode) => <ProtectedRoute>{element}</ProtectedRoute>;

export const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    id: "root",
    children: [
      {
        path: "/",
        element: protect(<IndexPage />),
        id: "home",
      },
      {
        path: "/login",
        element: (
          <PublicOnlyRoute>
            <LoginPage />
          </PublicOnlyRoute>
        ),
        id: "login",
      },
      {
        path: "/register",
        element: (
          <PublicOnlyRoute>
            <RegisterPage />
          </PublicOnlyRoute>
        ),
        id: "register",
      },
      {
        path: "/logmatch",
        element: protect(<LogMatchPage />),
        id: "logmatch",
      },
      {
        path: "/wishlist",
        element: protect(<Wishlist />),
        id: "wishlist",
      },
      {
        path: "/matchHistory",
        element: protect(<MatchHistoryPage />),
        id: "matchHistory",
      },
      {
        path: "/gameCollection",
        element: protect(<GamesPage />),
        id: "gameCollection",
      },
      {
        path: "/matchUtility",
        element: protect(<MatchUtilityPage />),
        id: "matchUtility",
      },
      {
        path: "/rulebooks",
        element: protect(<RulebooksPage />),
      },
      {
        path: "/rulebook-chat",
        element: protect(<RulebookChatPage />),
      },
      {
        path: "/rulebook-chat/:rulebook_id",
        element: protect(<RulebookChatPage />),
      },
      {
        path: "/create-scoresheet",
        element: protect(<ScoreSheetCreator />),
      },
      {
        path: "/scoreSheet",
        element: protect(<ScoreSheet />),
      },
      {
        path: "*",
        element: <NotFoundPage />,
      },
    ],
  },
]);