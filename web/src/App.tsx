// 纯网页版（H5 / PC）的外壳：复用桌面应用的页面与 store，只换了导航和路由。
// 路由是「地址栏参数 = 页面状态」：点导航用 pushState 写入新地址，手机返回键 / 手势返回触发 popstate 再按地址还原页面。
import { useEffect, useState } from "react";
import type { PageId } from "@app/components/Sidebar";
import Dashboard from "@app/pages/Dashboard";
import Guide from "@app/pages/Guide";
import TheoryLearn from "@app/pages/TheoryLearn";
import TheoryExam from "@app/pages/TheoryExam";
import PracticalTrain from "@app/pages/PracticalTrain";
import Report from "@app/pages/Report";
import { useStore } from "@app/lib/store";
import WebNav from "./components/WebNav";
import AssetSettings from "./components/AssetSettings";
import PracticalWeb from "./pages/PracticalWeb";
import { parseRoute, toSearch, type Route, type WebPage } from "./lib/route";
import { parseBases } from "./lib/runtime/packages";

const TITLES: Record<WebPage, string> = {
  home: "备考总览",
  guide: "报考指南",
  learn: "理论学习",
  exam: "模拟考试",
  practical: "实操训练",
  "practical-exam": "实操作答",
  report: "成绩错题",
};

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.search));
  const [lessonReturn, setLessonReturn] = useState<{ page: WebPage; label: string } | null>(null);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // 标签页标题跟着页面走（含直接打开深链的情况）
  useEffect(() => {
    document.title = `${TITLES[route.page]} · AI Trainer Prep 网页版`;
  }, [route.page]);

  // ?assets=地址1,地址2：打开网页就改用这些资源根目录（把换好镜像的链接直接发给别人用）。
  // 读到后从地址栏去掉，之后以「运行资源地址」设置里的为准
  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    if (!sp.has("assets")) return;
    useStore.getState().setAssetBases(parseBases(sp.get("assets") ?? "").bases);
    sp.delete("assets");
    const rest = sp.toString();
    history.replaceState(null, "", `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`);
  }, []);

  /** push = 新增一条历史（点导航）；replace = 顶掉当前地址（切题、考完返回首页） */
  const move = (r: Route, mode: "push" | "replace") => {
    const url = location.pathname + toSearch(r);
    if (mode === "replace") history.replaceState(null, "", url);
    else history.pushState(null, "", url);
    setRoute(r);
  };
  // 共享页面的 go 声明的是桌面应用的全部页面（含环境助手）；带 web 标记的页面不会再去环境助手，真去了就落到报考指南。
  // 已经停在这个页面就什么都不做：免得重复塞历史，也免得点了一下当前 tab 就把页面状态重置掉
  const go = (page: PageId) => {
    const target: WebPage = page === "env" ? "guide" : page;
    if (route.page === target) return;
    setLessonReturn(null);
    move({ page: target }, "push");
  };
  // 答题回顾 / 错题本「去看讲义」→ 理论学习直接落到该章，并记录返回来源
  const openLesson = (chapter: string, from?: WebPage) => {
    const src = from ?? route.page;
    if (src === "exam") setLessonReturn({ page: "exam", label: "返回模拟考试" });
    else if (src === "report") setLessonReturn({ page: "report", label: "返回成绩错题" });
    else setLessonReturn(null);
    move({ page: "learn", chapter }, "push");
  };
  const returnFromLesson = () => {
    if (!lessonReturn) return;
    const target = lessonReturn.page;
    setLessonReturn(null);
    move({ page: target }, "push");
  };
  const openPractical = (group: string, idx: number) => move({ page: "practical-exam", group, idx }, "push");

  return (
    <div className="h-full flex flex-col lg:flex-row">
      <WebNav page={route.page} onNavigate={go} />
      {/* 手机端底部 tab 是固定定位，内容区在底部让出它的高度 */}
      <main className="flex-1 min-w-0 min-h-0 pb-[calc(env(safe-area-inset-bottom)+3.5rem)] lg:pb-0">
        <div className="h-full">
          {route.page === "home" && <Dashboard web go={go} env={null} />}
          {route.page === "guide" && <Guide web go={go} />}
          {route.page === "learn" && (
            <TheoryLearn
              key={route.chapter ?? ""}
              go={go}
              initial={route.chapter}
              returnLabel={lessonReturn?.label}
              onReturn={lessonReturn ? returnFromLesson : undefined}
            />
          )}
          {route.page === "exam" && (
            <TheoryExam
              autoPaper={route.paper ?? null}
              onAutoPaperHandled={() => {
                if (route.paper) move({ page: "exam" }, "replace");
              }}
              onOpenLesson={(chapter) => openLesson(chapter, "exam")}
              // 深链开卷（?paper=official）下，「返回首页」要顶掉这条地址，否则返回键会再次进考试
              onHome={() => move({ page: "home" }, "replace")}
            />
          )}
          {route.page === "practical" && <PracticalTrain web openQ={openPractical} />}
          {route.page === "practical-exam" && (
            <PracticalWeb
              groupId={route.group ?? "2.2"}
              idx={route.idx ?? 0}
              showRef={!!route.ref}
              onSwitch={(group, idx) => move({ page: "practical-exam", group, idx }, "replace")}
            />
          )}
          {route.page === "report" && (
            <Report onGo={go} onWrongPractice={() => move({ page: "exam", paper: "wrong" }, "push")} onOpenLesson={(chapter) => openLesson(chapter, "report")} />
          )}
        </div>
      </main>
      <AssetSettings />
    </div>
  );
}
