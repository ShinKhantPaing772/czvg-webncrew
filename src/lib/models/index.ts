import { DataTypes, Model } from "sequelize";
import sequelize from "../database";

class Aircraft extends Model {
  declare id: number;
  declare name: string;
  declare ifaircraftid: string | null;
  declare liveryname: string | null;
  declare ifliveryid: string | null;
  declare notes: string | null;
  declare rankreq: number | null;
  declare awardreq: number | null;
  declare status: number;
}
Aircraft.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.TEXT, allowNull: false },
    ifaircraftid: { type: DataTypes.TEXT, allowNull: true },
    liveryname: { type: DataTypes.TEXT },
    ifliveryid: { type: DataTypes.TEXT },
    notes: { type: DataTypes.STRING(12) },
    rankreq: { type: DataTypes.INTEGER },
    awardreq: { type: DataTypes.INTEGER },
    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  {
    sequelize,
    modelName: "Aircraft",
    tableName: "aircraft",
    timestamps: false,
  },
);

class Rank extends Model {
  declare id: number;
  declare name: string;
  declare timereq: number;
  declare imageurl: string | null;
  declare barcount: number;
  declare bartone: "gold" | "white";
  declare starcount: number;
}
Rank.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    timereq: { type: DataTypes.INTEGER, allowNull: false },
    imageurl: { type: DataTypes.TEXT, allowNull: true },
    barcount: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 1, validate: { min: 0, max: 255 } },
    bartone: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "gold" },
    starcount: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0, validate: { min: 0, max: 255 } },
  },
  { sequelize, modelName: "Rank", tableName: "ranks", timestamps: false },
);

class Award extends Model {
  declare id: number;
  declare name: string;
  declare name_zh: string | null;
  declare description: string;
  declare description_zh: string | null;
  declare imageurl: string;
  declare featured: number | null;
  declare category: string;
  declare criteria: Record<string, unknown> | null;
}
Award.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.TEXT, allowNull: false },
    name_zh: { type: DataTypes.STRING(255), allowNull: true, defaultValue: null },
    description: { type: DataTypes.TEXT },
    description_zh: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    imageurl: { type: DataTypes.TEXT, allowNull: false },
    featured: { type: DataTypes.SMALLINT, allowNull: true, defaultValue: null },
    category: {
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: "milestone",
    },
    criteria: {
      type: DataTypes.JSON,
      allowNull: true,
      defaultValue: null,
    },
  },
  { sequelize, modelName: "Award", tableName: "awards", timestamps: false },
);

class Pilot extends Model {
  declare id: number;
  declare callsign: string;
  declare name: string;
  declare ifc: string;
  declare ifuserid: string;
  declare email: string;
  declare password: string;
  declare transhours: number;
  declare transflights: number;
  declare notes: string;
  declare status: number;
  declare joined: Date;
}
Pilot.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    callsign: { type: DataTypes.STRING(120), allowNull: false },
    name: { type: DataTypes.TEXT, allowNull: false },
    ifc: { type: DataTypes.TEXT, allowNull: false },
    ifuserid: { type: DataTypes.STRING(36) },
    email: { type: DataTypes.TEXT, allowNull: false },
    password: { type: DataTypes.TEXT, allowNull: false },
    transhours: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    transflights: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    notes: { type: DataTypes.STRING(1200), allowNull: false, defaultValue: "" },
    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    joined: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  { sequelize, modelName: "Pilot", tableName: "pilots", timestamps: false },
);

class AwardGranted extends Model {
  declare id: number;
  declare awardid: number;
  declare pilotid: number;
  declare dateawarded: string;
}
AwardGranted.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    awardid: { type: DataTypes.INTEGER, allowNull: false },
    pilotid: { type: DataTypes.INTEGER, allowNull: false },
    dateawarded: { type: DataTypes.DATEONLY, allowNull: false },
  },
  {
    sequelize,
    modelName: "AwardGranted",
    tableName: "awards_granted",
    timestamps: false,
  },
);

class Pirep extends Model {
  declare id: number;
  declare flightnum: string;
  declare departure: string;
  declare arrival: string;
  declare flighttime: number;
  declare pilotid: number;
  declare date: string;
  declare aircraftid: number;
  declare fuelused: number;
  declare multi: string;
  declare status: number;
}
Pirep.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    flightnum: { type: DataTypes.TEXT },
    departure: { type: DataTypes.STRING(4), allowNull: false },
    arrival: { type: DataTypes.STRING(4), allowNull: false },
    flighttime: { type: DataTypes.INTEGER, allowNull: false },
    pilotid: { type: DataTypes.INTEGER, allowNull: false },
    date: { type: DataTypes.DATEONLY, allowNull: false },
    aircraftid: { type: DataTypes.INTEGER, allowNull: false },
    fuelused: { type: DataTypes.INTEGER, allowNull: false },
    multi: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.INTEGER, defaultValue: 0 },
  },
  { sequelize, modelName: "Pirep", tableName: "pireps", timestamps: false },
);

class Multiplier extends Model {
  declare id: number;
  declare code: number;
  declare multiplier: number;
  declare name: string;
  declare minrankid: number | null;
}
Multiplier.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    code: { type: DataTypes.INTEGER, allowNull: false },
    multiplier: { type: DataTypes.DOUBLE, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    minrankid: { type: DataTypes.INTEGER },
  },
  {
    sequelize,
    modelName: "Multiplier",
    tableName: "multipliers",
    timestamps: false,
  },
);

class Permission extends Model {
  declare id: number;
  declare name: string;
  declare userid: number;
}
Permission.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    userid: { type: DataTypes.INTEGER, allowNull: false },
  },
  {
    sequelize,
    modelName: "Permission",
    tableName: "permissions",
    timestamps: false,
  },
);

class Route extends Model {
  declare id: number;
  declare fltnum: string;
  declare dep: string;
  declare arr: string;
  declare duration: number;
  declare notes: string;
  declare Aircraft: any;
}
Route.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fltnum: { type: DataTypes.TEXT },
    dep: { type: DataTypes.STRING(4), allowNull: false },
    arr: { type: DataTypes.STRING(4), allowNull: false },
    duration: { type: DataTypes.INTEGER, allowNull: false },
    notes: { type: DataTypes.TEXT },
  },
  { sequelize, modelName: "Route", tableName: "routes", timestamps: false },
);

class RouteAircraft extends Model {
  declare id: number;
  declare routeid: number;
  declare aircraftid: number;
}
RouteAircraft.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    routeid: { type: DataTypes.INTEGER, allowNull: false },
    aircraftid: { type: DataTypes.INTEGER, allowNull: false },
  },
  {
    sequelize,
    modelName: "RouteAircraft",
    tableName: "route_aircraft",
    timestamps: false,
  },
);

class News extends Model {
  declare id: number;
  declare subject: string;
  declare content: string;
  declare author: string;
  declare dateposted: Date;
  declare status: number;
}
News.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    subject: { type: DataTypes.TEXT, allowNull: false },
    content: { type: DataTypes.TEXT, allowNull: false },
    author: { type: DataTypes.TEXT },
    dateposted: { type: DataTypes.DATE },
    status: { type: DataTypes.INTEGER },
  },
  { sequelize, modelName: "News", tableName: "news", timestamps: false },
);

class Notification extends Model {
  declare id: number;
  declare pilotid: number;
  declare icon: string;
  declare subject: string;
  declare content: string;
  declare datetime: Date;
  declare read_at: Date | null;
}
Notification.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    pilotid: { type: DataTypes.INTEGER, allowNull: false },
    icon: { type: DataTypes.STRING(20), allowNull: false },
    subject: { type: DataTypes.STRING(20), allowNull: false },
    content: { type: DataTypes.STRING(60), allowNull: false },
    datetime: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    // No defaultValue on purpose: INSERTs then leave the column out, so award
    // grants still record notifications on a database without the
    // 20261104_notifications_read_at migration.
    read_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    sequelize,
    modelName: "Notification",
    tableName: "notifications",
    timestamps: false,
  },
);

class Application extends Model {
  declare id: number;
  declare pilotid: number;
  declare exam_status: number;
  declare exam_score: number | null;
  declare exam_completed_at: Date | null;
  declare exam_result_received_at: Date | null;
  declare flight_replay_url: string | null;
  declare flight_replay_submitted_at: Date | null;
  declare discord_invite_url: string | null;
  declare discord_invite_sent_at: Date | null;
  declare if_grade: number | null;
  declare if_violations: number | null;
  declare if_metrics_updated_at: Date | null;
  declare notes: string | null;
  declare created_at: Date;
  declare updated_at: Date;
}
Application.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    pilotid: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    exam_status: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
    exam_score: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    exam_completed_at: { type: DataTypes.DATE, allowNull: true },
    exam_result_received_at: { type: DataTypes.DATE, allowNull: true },
    flight_replay_url: { type: DataTypes.TEXT, allowNull: true },
    flight_replay_submitted_at: { type: DataTypes.DATE, allowNull: true },
    discord_invite_url: { type: DataTypes.TEXT, allowNull: true },
    discord_invite_sent_at: { type: DataTypes.DATE, allowNull: true },
    if_grade: { type: DataTypes.INTEGER, allowNull: true },
    if_violations: { type: DataTypes.INTEGER, allowNull: true },
    if_metrics_updated_at: { type: DataTypes.DATE, allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },
    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    updated_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    modelName: "Application",
    tableName: "applications",
    timestamps: false,
  },
);

class PirepComment extends Model {
  declare id: number;
  declare pirepid: number;
  declare userid: number;
  declare content: string;
  declare dateposted: Date;
}
PirepComment.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    pirepid: { type: DataTypes.INTEGER, allowNull: false },
    userid: { type: DataTypes.INTEGER, allowNull: false },
    content: { type: DataTypes.TEXT, allowNull: false },
    dateposted: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    modelName: "PirepComment",
    tableName: "pireps_comments",
    timestamps: false,
  },
);

// Associations
Aircraft.belongsTo(Rank, { foreignKey: "rankreq" });
Aircraft.belongsTo(Award, { foreignKey: "awardreq" });
Pilot.belongsToMany(Award, {
  through: AwardGranted,
  foreignKey: "pilotid",
  otherKey: "awardid",
});
Award.belongsToMany(Pilot, {
  through: AwardGranted,
  foreignKey: "awardid",
  otherKey: "pilotid",
});
Pirep.belongsTo(Pilot, { foreignKey: "pilotid" });
Pirep.belongsTo(Aircraft, { foreignKey: "aircraftid" });
Pirep.hasMany(PirepComment, { foreignKey: "pirepid", as: "Comments" });
PirepComment.belongsTo(Pirep, { foreignKey: "pirepid", as: "Pirep" });
PirepComment.belongsTo(Pilot, { foreignKey: "userid", as: "User" });
Pilot.hasMany(PirepComment, { foreignKey: "userid", as: "Comments" });
Route.belongsToMany(Aircraft, {
  through: RouteAircraft,
  foreignKey: "routeid",
  otherKey: "aircraftid",
});
Pilot.hasMany(Permission, { foreignKey: "userid" });
Permission.belongsTo(Pilot, { foreignKey: "userid" });
Pilot.hasOne(Application, { foreignKey: "pilotid" });
Application.belongsTo(Pilot, { foreignKey: "pilotid" });

import Token from "./token";
import OTP from "./otp";

export const models = {
  Aircraft,
  Rank,
  Award,
  Pilot,
  AwardGranted,
  Pirep,
  Multiplier,
  Permission,
  Route,
  RouteAircraft,
  News,
  Notification,
  Application,
  PirepComment,
  Token,
  OTP,
};
