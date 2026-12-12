-- =====================================================================
-- 机场设备管理系统 - MySQL 建表脚本
-- 与 prisma/schema.prisma 保持同步（基于 Prisma 生成的迁移 SQL）
--
-- 使用方式:
--   mysql -u root -p < schema_mysql.sql
--
-- 或者通过 Prisma 直接推送（推荐，自动与 schema.prisma 对齐）:
--   1. 修改 prisma/schema.prisma: provider = "mysql"
--   2. 修改 .env: DATABASE_URL="mysql://user:pass@host:3306/dbname"
--   3. npx prisma db push
-- =====================================================================

CREATE TABLE IF NOT EXISTS User (
    id          VARCHAR(36)  NOT NULL PRIMARY KEY,
    username    VARCHAR(100) NOT NULL,
    password    VARCHAR(255) NOT NULL,
    name        VARCHAR(100) NOT NULL,
    role        VARCHAR(20)  NOT NULL DEFAULT 'user',
    isActive    TINYINT(1)   NOT NULL DEFAULT 1,
    createdAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY User_username_key (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS Station (
    id          VARCHAR(36)  NOT NULL PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    code        VARCHAR(50)  NOT NULL,
    type        VARCHAR(50)  NOT NULL,
    description TEXT,
    positionX   INT          NOT NULL DEFAULT 0,
    positionY   INT          NOT NULL DEFAULT 0,
    isActive    TINYINT(1)   NOT NULL DEFAULT 1,
    createdAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY Station_code_key (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS Counter (
    id          VARCHAR(36)  NOT NULL PRIMARY KEY,
    stationId   VARCHAR(36)  NOT NULL,
    name        VARCHAR(200) NOT NULL,
    position    INT          NOT NULL,
    isActive    TINYINT(1)   NOT NULL DEFAULT 1,
    createdAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT Counter_stationId_fkey
        FOREIGN KEY (stationId) REFERENCES Station(id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS DeviceType (
    id          VARCHAR(36)  NOT NULL PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    category    VARCHAR(100) NOT NULL,
    description TEXT,
    icon        VARCHAR(100),
    attributes  TEXT         NOT NULL DEFAULT '{}',
    isActive    TINYINT(1)   NOT NULL DEFAULT 1,
    createdAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY DeviceType_name_key (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS Device (
    id            VARCHAR(36)  NOT NULL PRIMARY KEY,
    name          VARCHAR(200) NOT NULL,
    typeId        VARCHAR(36)  NOT NULL,
    serialNumber  VARCHAR(100) NOT NULL,
    status        VARCHAR(50)  NOT NULL DEFAULT 'standby',
    stationId     VARCHAR(36),
    counterId     VARCHAR(36),
    position      INT          NOT NULL DEFAULT 0,
    customData    TEXT         NOT NULL DEFAULT '{}',
    notes         TEXT,
    isActive      TINYINT(1)   NOT NULL DEFAULT 1,
    createdAt     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY Device_serialNumber_key (serialNumber),
    CONSTRAINT Device_typeId_fkey
        FOREIGN KEY (typeId) REFERENCES DeviceType(id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT Device_stationId_fkey
        FOREIGN KEY (stationId) REFERENCES Station(id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT Device_counterId_fkey
        FOREIGN KEY (counterId) REFERENCES Counter(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS DeviceChangeRecord (
    id            VARCHAR(36) NOT NULL PRIMARY KEY,
    deviceId      VARCHAR(36) NOT NULL,
    fromStationId VARCHAR(36),
    toStationId   VARCHAR(36),
    fromCounterId VARCHAR(36),
    toCounterId   VARCHAR(36),
    fromStatus    VARCHAR(50),
    toStatus      VARCHAR(50),
    reason        TEXT        NOT NULL,
    operatorId    VARCHAR(36) NOT NULL,
    operatorName  VARCHAR(100) NOT NULL,
    notes         TEXT,
    createdAt     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT DeviceChangeRecord_deviceId_fkey
        FOREIGN KEY (deviceId) REFERENCES Device(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT DeviceChangeRecord_operatorId_fkey
        FOREIGN KEY (operatorId) REFERENCES User(id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT DeviceChangeRecord_fromStationId_fkey
        FOREIGN KEY (fromStationId) REFERENCES Station(id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT DeviceChangeRecord_toStationId_fkey
        FOREIGN KEY (toStationId) REFERENCES Station(id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT DeviceChangeRecord_fromCounterId_fkey
        FOREIGN KEY (fromCounterId) REFERENCES Counter(id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT DeviceChangeRecord_toCounterId_fkey
        FOREIGN KEY (toCounterId) REFERENCES Counter(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS PaperChangeRecord (
    id           VARCHAR(36)  NOT NULL PRIMARY KEY,
    deviceId     VARCHAR(36)  NOT NULL,
    paperType    VARCHAR(100) NOT NULL,
    quantity     INT          NOT NULL DEFAULT 1,
    notes        TEXT,
    operatorId   VARCHAR(36)  NOT NULL,
    operatorName VARCHAR(100) NOT NULL,
    createdAt    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT PaperChangeRecord_deviceId_fkey
        FOREIGN KEY (deviceId) REFERENCES Device(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT PaperChangeRecord_operatorId_fkey
        FOREIGN KEY (operatorId) REFERENCES User(id)
        ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ConsumableRecord (
    id              VARCHAR(36)  NOT NULL PRIMARY KEY,
    deviceId        VARCHAR(36)  NOT NULL,
    consumableType  VARCHAR(100) NOT NULL,
    operatorId      VARCHAR(36)  NOT NULL,
    operatorName    VARCHAR(100) NOT NULL,
    quantity        INT          NOT NULL DEFAULT 1,
    notes           TEXT,
    createdAt       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ConsumableRecord_deviceId_fkey
        FOREIGN KEY (deviceId) REFERENCES Device(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT ConsumableRecord_operatorId_fkey
        FOREIGN KEY (operatorId) REFERENCES User(id)
        ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS AuditLog (
    id           VARCHAR(36) NOT NULL PRIMARY KEY,
    userId       VARCHAR(36),
    action       VARCHAR(100) NOT NULL,
    resourceType VARCHAR(100) NOT NULL,
    resourceId   VARCHAR(36),
    details      TEXT        NOT NULL DEFAULT '{}',
    ipAddress    VARCHAR(50),
    userAgent    TEXT,
    createdAt    DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT AuditLog_userId_fkey
        FOREIGN KEY (userId) REFERENCES User(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
