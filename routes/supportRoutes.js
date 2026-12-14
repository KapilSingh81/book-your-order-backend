import express from "express";
import { listMine, create } from "../controller/supportController.js";
import Auth from "../middleware/auth.js";

const supportRouter = express.Router();
supportRouter.use(Auth);

supportRouter.get("/list", listMine);
supportRouter.post("/create", create);

export default supportRouter;
