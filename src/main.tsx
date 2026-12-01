import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import AutoThumb from "./AutoThumb";
import "./styles.css";

const auto = /^#autothumb=(.+)$/.exec(location.hash);
createRoot(document.getElementById("root")!).render(
  auto ? <AutoThumb recordingId={decodeURIComponent(auto[1])} /> : <React.StrictMode><App /></React.StrictMode>,
);
