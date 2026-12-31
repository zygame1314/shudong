CREATE INDEX IF NOT EXISTS idx_files_parent_path_dir_name
ON files (parent_path, is_directory DESC, name ASC);
