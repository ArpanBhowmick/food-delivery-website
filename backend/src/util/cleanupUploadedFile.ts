import fs from "fs";

export const cleanupUploadedFile = (filePath?: string): void => {
  if (!filePath) return;

  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (cleanupError) {
    console.error("Failed to clean up temporary uploaded file:", cleanupError);
  }
};
