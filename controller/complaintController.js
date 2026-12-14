import ResponseService from "../utils/httpService.js";
import { complaintModel, tableModel } from "../model/index.js";
import { hotelIdOf, toId, isBlank } from "../utils/hotelScope.js";

const list = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const rows = await complaintModel.findAll({
            where: { fk_hotel_id: hotelId },
            include: [{ model: tableModel, as: "table", attributes: ["table_number"] }],
            order: [["pk_complaint_id", "DESC"]],
            limit: 100,
        });
        return ResponseService.success(res, "Complaints retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const updateStatus = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid complaint id is required");
        const row = await complaintModel.findOne({ where: { pk_complaint_id: id, fk_hotel_id: hotelIdOf(req) } });
        if (!row) return ResponseService.notFound(res, "Complaint not found");

        const { status, resolution_note } = req.body;
        const changes = {};
        if (status !== undefined) {
            if (!["open", "in_review", "resolved"].includes(status)) return ResponseService.badRequest(res, "Invalid status");
            changes.status = status;
        }
        if (resolution_note !== undefined) changes.resolution_note = isBlank(resolution_note) ? null : String(resolution_note).trim().slice(0, 1000);
        await row.update(changes);
        return ResponseService.success(res, "Complaint updated", row);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export { list, updateStatus };
