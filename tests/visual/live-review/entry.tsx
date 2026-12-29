import { useEffect } from "react";
import { createRoot } from "react-dom/client";

import { Review } from "./review";
import { FRAME, receive, useReview } from "./store";
import { Frame } from "./workspace";

window.addEventListener("message", (event) => {
  if (FRAME && event.data?.review === "receive") receive(event.data.next);
});

function One() {
  const { dark } = useReview();
  useEffect(() => void document.documentElement.classList.toggle("dark", dark), [dark]);
  useEffect(() => {
    if (window.parent !== window) window.parent.postMessage({ review: "ready", design: FRAME }, "*");
  }, []);
  return <Frame />;
}

createRoot(document.getElementById("root")!).render(FRAME ? <One /> : <Review />);
