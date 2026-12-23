import React from "react"
import { createRoot } from "react-dom/client"
import Student from "./student"
const code = location.pathname.split("/")[2]
createRoot(document.getElementById("root")).render(<Student code={code} />)
