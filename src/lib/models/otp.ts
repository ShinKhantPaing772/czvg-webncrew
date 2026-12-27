import { DataTypes, Model } from "sequelize";
import sequelize from "../database";

class OTP extends Model {
  declare id: number;
  declare email: string;
  declare otp: string;
  declare expires: Date;
  declare createdAt: Date;
  declare updatedAt: Date;
}

OTP.init(
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    email: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    otp: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    expires: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    sequelize,
    modelName: "OTP",
    tableName: "otps",
    timestamps: true,
  }
);

export default OTP;
