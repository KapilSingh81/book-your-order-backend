import ResponseService from "../utils/httpService.js";
import { supportTicketModel } from "../model/index.js";
import { hotelIdOf, isBlank } from "../utils/hotelScope.js";

const listMine = async (req, res) => {
    try {
        const rows = await supportTicketModel.findAll({
            where: { fk_hotel_id: hotelIdOf(req) },
            order: [["pk_ticket_id", "DESC"]],
            limit: 100,
        });
        return ResponseService.success(res, "Support tickets retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const create = async (req, res) => {
    try {
        const { subject, description, priority } = req.body;
        if (isBlank(subject) || isBlank(description)) return ResponseService.badRequest(res, "Subject and description are required");

        const row = await supportTicketModel.create({
            ticket_no: `SUP-${Date.now().toString().slice(-6)}`,
            source_type: "hotel_staff",
            fk_hotel_id: hotelIdOf(req),
            fk_staff_id: req.user.pk_staff_id,
            contact_name: req.user.staff_name,
            contact_info: req.user.email,
            subject: String(subject).trim().slice(0, 140),
            description: String(description).trim().slice(0, 2000),
            priority: ["low", "medium", "high"].includes(priority) ? priority : "medium",
            status: "open",
        });
        return ResponseService.created(res, "Support ticket created", row);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export { listMine, create };
