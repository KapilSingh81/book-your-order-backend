import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const dishRatingModel = dbConnect.define("dish_rating", {
    pk_rating_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_dish_id: { type: DataTypes.INTEGER, allowNull: false },
    client_id: { type: DataTypes.STRING(64), allowNull: false },
    rating: { type: DataTypes.SMALLINT, allowNull: false, validate: { min: 1, max: 5 } },
}, {
    tableName: "dish_rating",
    freezeTableName: true,
    timestamps: true,
    indexes: [
        { fields: ["fk_dish_id"] },
        { unique: true, fields: ["fk_dish_id", "client_id"] },
        { name: "dish_rating_hotel_updated", fields: ["fk_hotel_id", "updatedAt"] },
    ],
});
