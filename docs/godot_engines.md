# Godot engines in Windows Hub

## 문서 목적

프로젝트를 열기 전에 Godot 엔진을 관리하고 제품 초안에서 엔진을 선택하는 방법을 설명한다.

## Manage local engines

Connect Hub to Runner. In either the regular menu or the Compact menu, choose **Project → Godot Engine Management**.

- Enter an absolute installation folder. **Use for future installs** leaves existing engines in place. **Move managed engines** asks you to confirm the destination.
- Under **Add engine**, load the stable releases, choose a version and edition, then select **Install**. Check the path and confirm. To use an existing editor, enter its absolute executable path and choose **Register executable**.
- Select an engine on the left to inspect its executable and export template status on the right. **Set as default** changes the local default. It leaves existing Product requirements intact.
- For a managed engine, check the template version and folder. Choose **Install export templates** to download the matching official package or **Delete export templates** to remove a managed copy. Check the version, edition and destination in the confirmation dialog. Choose **Cancel** to leave the folder unchanged.
- If no template action appears, check the status and selected engine. For example, a shared copy cannot be deleted while another engine uses it. After an outside change, refresh and review the current destination before trying again.
- **Delete managed engine** removes the selected managed installation. **Unregister only** keeps external files on disk. Check the target and the default warning before confirming.
- Use **Refresh** after changes outside Hub. If a request fails, check **Engine activity** and the reported path or error before retrying.

## Choose an engine for a Product

In Project Settings, New Project or Add Product, choose the Godot type. In Link Existing Project, select the folder containing `project.godot` and continue through source control to the engine fields.

Select **Choose Godot engine**. Choose an installed editor, install a release or register an executable. For a missing requirement, **Install required engine** uses the requested version and edition. A successful selection returns to the same draft. Cancel a pending confirmation to leave the draft unchanged.

Check the version and edition before continuing to Review. Use the usual Apply or registration action to save the Product. Discarding a draft does not undo a local installation. If selection fails after an installation, refresh the picker and select the installed engine again.

## Configure a Godot Product

In Project Management, open the Product’s Settings and select Godot.

- Expand **Editor Integration** to select WorkspaceGodotMCP. Use its separate enable switch to activate the integration.
- In **Add-ons**, select BuildWeave. Expand its settings, open **Build** and select **Godot**. Return to Add-ons.
- Select Data Sheet Pipeline and open its deployments. Choose **GDScript** or **Godot .NET**, enter a project-relative destination such as `Game Data`, and accept the deployment. Use Back to return to the Settings root.

Review the changes before choosing Apply or Discard. Finish editing before using **Load options** to inspect BuildWeave actions. In affected Runner versions, loading actions first can prevent path entry or Review. If that happens, note your changes before discarding and reopening the draft.
