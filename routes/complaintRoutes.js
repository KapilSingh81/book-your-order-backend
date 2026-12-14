import express from "express";
import { list, updateStatus } from "../controller/complaintController.js";
import Auth, { allow } from "../middleware/auth.js";

const complaintRouter = express.Router();
complaintRouter.use(Auth, allow("owner"));

complaintRouter.get("/list", list);
complaintRouter.patch("/:id", updateStatus);

export default complaintRouter;
