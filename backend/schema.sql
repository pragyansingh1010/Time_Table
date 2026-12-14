-- TIME TABLE — MySQL schema (MySQL 8.0+)
-- The Java server also runs this automatically at startup.
-- Entity ids are scoped to their owner, so two users can never collide.

CREATE DATABASE IF NOT EXISTS timetable
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE timetable;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  email VARCHAR(190) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sessions (
  token CHAR(64) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  KEY idx_sessions_user (user_id),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS teachers (
  user_id CHAR(36) NOT NULL,
  id VARCHAR(40) NOT NULL,
  name VARCHAR(80) NOT NULL,
  department VARCHAR(80) NOT NULL DEFAULT '',
  email VARCHAR(190) NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id),
  CONSTRAINT fk_teachers_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rooms (
  user_id CHAR(36) NOT NULL,
  id VARCHAR(40) NOT NULL,
  name VARCHAR(80) NOT NULL,
  capacity INT NOT NULL DEFAULT 0,
  kind VARCHAR(60) NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id),
  CONSTRAINT fk_rooms_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS courses (
  user_id CHAR(36) NOT NULL,
  id VARCHAR(40) NOT NULL,
  code VARCHAR(24) NOT NULL,
  title VARCHAR(120) NOT NULL,
  teacher_id VARCHAR(40) NULL,
  weekly_periods INT NOT NULL DEFAULT 3,
  students INT NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id),
  CONSTRAINT fk_courses_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS settings (
  user_id CHAR(36) NOT NULL PRIMARY KEY,
  start_time CHAR(5) NOT NULL DEFAULT '08:00',
  period_minutes INT NOT NULL DEFAULT 60,
  period_count INT NOT NULL DEFAULT 6,
  days VARCHAR(20) NOT NULL DEFAULT '0,1,2,3,4',
  term VARCHAR(60) NOT NULL DEFAULT '',
  CONSTRAINT fk_settings_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS entries (
  user_id CHAR(36) NOT NULL,
  id VARCHAR(40) NOT NULL,
  day TINYINT NOT NULL,
  period TINYINT NOT NULL,
  section VARCHAR(40) NOT NULL,
  course_id VARCHAR(40) NOT NULL,
  teacher_id VARCHAR(40) NOT NULL,
  room_id VARCHAR(40) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id),
  KEY idx_entries_slot (user_id, day, period),
  CONSTRAINT fk_entries_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_entries_course FOREIGN KEY (user_id, course_id) REFERENCES courses (user_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_entries_teacher FOREIGN KEY (user_id, teacher_id) REFERENCES teachers (user_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_entries_room FOREIGN KEY (user_id, room_id) REFERENCES rooms (user_id, id) ON DELETE CASCADE
) ENGINE=InnoDB;
