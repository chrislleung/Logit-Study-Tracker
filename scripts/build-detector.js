const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname,'..');
const env={...process.env,PYTHONUTF8:'1',YOLO_OFFLINE:'true',YOLO_CONFIG_DIR:path.join(root,'dist/detector-config'),PYINSTALLER_CONFIG_DIR:path.join(root,'dist/pyinstaller-cache')};
fs.mkdirSync(env.YOLO_CONFIG_DIR,{recursive:true});
function run(cmd,args) {
  const result=spawnSync(cmd,args,{cwd:root,env,stdio:'inherit',windowsHide:true});
  if (result.error) throw result.error;
  if (result.status!==0) process.exit(result.status || 1);
}
run('python',['-m','PyInstaller','--noconfirm','--onedir','--name','distraction_detector','--distpath','dist/native',
  '--workpath','dist/pyinstaller','--specpath','dist','--collect-data','ultralytics','--hidden-import','engineio.async_drivers.threading',
  ...['yolov8n.pt','yolov8n-pose.pt'].flatMap(file=>['--add-data',path.join(root,'src',file)+';.']),
  ...['openpyxl','tkinter','IPython','pytest','PyQt5','PyQt6','jupyter'].flatMap(name=>['--exclude-module',name]),
  path.join(root,'src/distraction_detector.py')]);
run(path.join(root,'dist/native/distraction_detector/distraction_detector.exe'),['--self-test']);
